// Ported from Anki: rslib/src/scheduler/states/review.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import type { MemoryState, NextStates } from "../fsrs/next_states.js";
import { as_u32, clamp, f32, round } from "../rust.js";
import { minimum_review_fuzz_interval } from "./fuzz.js";
import type { IntervalKind } from "./interval_kind.js";
import type { CardState, RevlogReviewKind, SchedulingStates, StateContext } from "./mod.js";
import type { RelearnState } from "./relearning.js";

export const INITIAL_EASE_FACTOR = f32(2.5);
export const MINIMUM_EASE_FACTOR = f32(1.3);
export const EASE_FACTOR_AGAIN_DELTA = f32(-0.2);
export const EASE_FACTOR_HARD_DELTA = f32(-0.15);
export const EASE_FACTOR_EASY_DELTA = f32(0.15);

export interface ReviewState {
  kind: "Review";
  scheduled_days: number;
  elapsed_days: number;
  ease_factor: number;
  lapses: number;
  leeched: boolean;
  memory_state: MemoryState | null;
}

/** `impl Default for ReviewState` */
export function review_state_default(): ReviewState {
  return {
    kind: "Review",
    scheduled_days: 0,
    elapsed_days: 0,
    ease_factor: INITIAL_EASE_FACTOR,
    lapses: 0,
    leeched: false,
    memory_state: null,
  };
}

export function days_late(self: ReviewState): number {
  return self.elapsed_days - self.scheduled_days;
}

export function interval_kind(self: ReviewState): IntervalKind {
  // fixme: maybe use elapsed days in the future? would only
  // make sense for revlog's lastIvl, not for future interval
  return { kind: "InDays", days: self.scheduled_days };
}

export function revlog_kind(self: ReviewState): RevlogReviewKind {
  if (days_late(self) < 0) {
    return "Filtered";
  } else {
    return "Review";
  }
}

export function next_states(self: ReviewState, ctx: StateContext): SchedulingStates {
  const [hard_interval, good_interval, easy_interval] = passing_review_intervals(self, ctx);

  return {
    current: self,
    again: answer_again(self, ctx),
    hard: answer_hard(self, hard_interval, ctx),
    good: answer_good(self, good_interval, ctx),
    easy: answer_easy(self, easy_interval, ctx),
  };
}

export function failing_review_interval(
  self: ReviewState,
  ctx: StateContext,
): [number, MemoryState | null] {
  const states = ctx.fsrs_next_states;
  if (states !== null) {
    // In FSRS, fuzz is applied when the card leaves the relearning
    // stage
    return [states.again.interval, states.again.memory];
  } else {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(ctx.minimum_lapse_interval);
    const interval = ctx.with_review_fuzz(
      f32(Math.max(f32(self.scheduled_days), 1.0) * ctx.lapse_multiplier),
      minimum,
      maximum,
    );
    return [f32(interval), null];
  }
}

function answer_again(self: ReviewState, ctx: StateContext): CardState {
  const lapses = self.lapses + 1;
  const leeched = leech_threshold_met(lapses, ctx.leech_threshold);
  const [scheduled_days, memory_state] = failing_review_interval(self, ctx);
  const again_review: ReviewState = {
    kind: "Review",
    scheduled_days: as_u32(Math.max(round(scheduled_days), 1.0)),
    elapsed_days: 0,
    ease_factor: Math.max(f32(self.ease_factor + EASE_FACTOR_AGAIN_DELTA), MINIMUM_EASE_FACTOR),
    lapses,
    leeched,
    memory_state,
  };
  const again_relearn: RelearnState = {
    kind: "Relearning",
    learning: {
      kind: "Learning",
      remaining_steps: ctx.relearn_steps.remaining_for_failed(),
      scheduled_secs: as_u32(f32(scheduled_days * 86_400.0)),
      elapsed_secs: 0,
      memory_state,
    },
    review: again_review,
  };

  const again_delay = ctx.relearn_steps.again_delay_secs_learn();
  if (again_delay !== null) {
    return {
      kind: "Relearning",
      learning: {
        kind: "Learning",
        remaining_steps: ctx.relearn_steps.remaining_for_failed(),
        scheduled_secs: again_delay,
        elapsed_secs: 0,
        memory_state,
      },
      review: again_review,
    };
  } else if (
    ctx.fsrs_allow_short_term &&
    (ctx.fsrs_short_term_with_steps_enabled || ctx.relearn_steps.is_empty()) &&
    scheduled_days < 0.5
  ) {
    return again_relearn;
  } else {
    return again_review;
  }
}

function answer_hard(self: ReviewState, scheduled_days: number, ctx: StateContext): ReviewState {
  return {
    ...self,
    scheduled_days,
    elapsed_days: 0,
    ease_factor: Math.max(f32(self.ease_factor + EASE_FACTOR_HARD_DELTA), MINIMUM_EASE_FACTOR),
    memory_state: ctx.fsrs_next_states?.hard.memory ?? null,
  };
}

function answer_good(self: ReviewState, scheduled_days: number, ctx: StateContext): ReviewState {
  return {
    ...self,
    scheduled_days,
    elapsed_days: 0,
    memory_state: ctx.fsrs_next_states?.good.memory ?? null,
  };
}

function answer_easy(self: ReviewState, scheduled_days: number, ctx: StateContext): ReviewState {
  return {
    ...self,
    scheduled_days,
    elapsed_days: 0,
    ease_factor: f32(self.ease_factor + EASE_FACTOR_EASY_DELTA),
    memory_state: ctx.fsrs_next_states?.easy.memory ?? null,
  };
}

/**
 * Return the intervals for hard, good and easy, each of which depends on
 * the previous.
 */
export function passing_review_intervals(
  self: ReviewState,
  ctx: StateContext,
): [number, number, number] {
  const states = ctx.fsrs_next_states;
  if (states !== null) {
    return passing_fsrs_review_intervals(self, ctx, states);
  } else if (days_late(self) < 0) {
    return passing_early_review_intervals(self, ctx);
  } else {
    return passing_nonearly_review_intervals(self, ctx);
  }
}

function passing_fsrs_review_intervals(
  self: ReviewState,
  ctx: StateContext,
  states: NextStates,
): [number, number, number] {
  const hard = constrain_passing_interval(
    ctx,
    states.hard.interval,
    Math.max(
      minimum_review_fuzz_interval(states.hard.interval, self.scheduled_days, ctx.maximum_review_interval),
      1,
    ),
    true,
  );
  const good = constrain_passing_interval(
    ctx,
    states.good.interval,
    Math.max(
      minimum_review_fuzz_interval(states.good.interval, self.scheduled_days, ctx.maximum_review_interval),
      hard + 1,
    ),
    true,
  );
  const easy = constrain_passing_interval(
    ctx,
    states.easy.interval,
    Math.max(
      minimum_review_fuzz_interval(states.easy.interval, self.scheduled_days, ctx.maximum_review_interval),
      good + 1,
    ),
    true,
  );
  return [hard, good, easy];
}

function passing_nonearly_review_intervals(
  self: ReviewState,
  ctx: StateContext,
): [number, number, number] {
  const current_interval = Math.max(f32(self.scheduled_days), 1.0);
  const days_late_ = f32(Math.max(days_late(self), 0));

  // hard
  const hard_factor = ctx.hard_multiplier;
  const hard_minimum = hard_factor <= 1.0 ? 0 : self.scheduled_days + 1;
  const hard_interval = constrain_passing_interval(
    ctx,
    f32(current_interval * hard_factor),
    hard_minimum,
    true,
  );
  // good
  const good_minimum = hard_factor <= 1.0 ? self.scheduled_days + 1 : hard_interval + 1;
  const good_interval = constrain_passing_interval(
    ctx,
    f32(f32(current_interval + f32(days_late_ / 2.0)) * self.ease_factor),
    good_minimum,
    true,
  );
  // easy
  const easy_interval = constrain_passing_interval(
    ctx,
    f32(f32(f32(current_interval + days_late_) * self.ease_factor) * ctx.easy_multiplier),
    good_interval + 1,
    true,
  );

  return [hard_interval, good_interval, easy_interval];
}

/**
 * Mostly direct port from the Python version for now, so we can confirm
 * implementation is correct.
 * FIXME: this needs reworking in the future; it overly penalizes reviews
 * done shortly before the due date.
 */
function passing_early_review_intervals(
  self: ReviewState,
  ctx: StateContext,
): [number, number, number] {
  const scheduled = Math.max(f32(self.scheduled_days), 1.0);
  const elapsed = f32(self.elapsed_days);

  const hard_interval = (() => {
    const factor = ctx.hard_multiplier;
    const half_usual = f32(factor / 2.0);
    return constrain_passing_interval(
      ctx,
      Math.max(f32(elapsed * factor), f32(scheduled * half_usual)),
      0,
      false,
    );
  })();

  const good_interval = constrain_passing_interval(
    ctx,
    Math.max(f32(elapsed * self.ease_factor), scheduled),
    0,
    false,
  );

  const easy_interval = (() => {
    const reduced_bonus = f32(ctx.easy_multiplier - f32(f32(ctx.easy_multiplier - 1.0) / 2.0));
    return constrain_passing_interval(
      ctx,
      f32(Math.max(f32(elapsed * self.ease_factor), scheduled) * reduced_bonus),
      0,
      false,
    );
  })();

  return [hard_interval, good_interval, easy_interval];
}

/**
 * True when lapses is at threshold, or every half threshold after that.
 * Non-even thresholds round up the half threshold.
 */
export function leech_threshold_met(lapses: number, threshold: number): boolean {
  if (threshold > 0) {
    const half_threshold = as_u32(Math.max(Math.ceil(f32(f32(threshold) / 2.0)), 1.0));
    // at threshold, and every half threshold after that, rounding up
    return lapses >= threshold && (lapses - threshold) % half_threshold === 0;
  } else {
    return false;
  }
}

/**
 * Transform the provided hard/good/easy interval.
 * - Apply configured interval multiplier if not FSRS.
 * - Apply fuzz.
 * - Ensure it is at least `minimum`, and at least 1.
 * - Ensure it is at or below the configured maximum interval.
 */
function constrain_passing_interval(
  ctx: StateContext,
  interval: number,
  minimum: number,
  fuzz: boolean,
): number {
  interval = ctx.fsrs_next_states !== null ? interval : f32(interval * ctx.interval_multiplier);
  const [min, max] = ctx.min_and_max_review_intervals(minimum);
  if (fuzz) {
    return ctx.with_review_fuzz(interval, min, max);
  } else {
    return clamp(as_u32(round(interval)), min, max);
  }
}
