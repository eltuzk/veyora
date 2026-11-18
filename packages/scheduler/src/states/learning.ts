// Ported from Anki: rslib/src/scheduler/states/learning.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import type { MemoryState } from "../fsrs/next_states.js";
import { as_u32, f32, round } from "../rust.js";
import type { IntervalKind } from "./interval_kind.js";
import type { CardState, RevlogReviewKind, SchedulingStates, StateContext } from "./mod.js";
import type { ReviewState } from "./review.js";
import { review_state_default } from "./review.js";

export interface LearnState {
  kind: "Learning";
  remaining_steps: number;
  scheduled_secs: number;
  elapsed_secs: number;
  memory_state: MemoryState | null;
}

export function interval_kind(self: LearnState): IntervalKind {
  return { kind: "InSecs", secs: self.scheduled_secs };
}

export function revlog_kind(_self: LearnState): RevlogReviewKind {
  return "Learning";
}

export function next_states(self: LearnState, ctx: StateContext): SchedulingStates {
  return {
    current: self,
    again: answer_again(self, ctx),
    hard: answer_hard(self, ctx),
    good: answer_good(self, ctx),
    easy: answer_easy(self, ctx),
  };
}

function answer_again(_self: LearnState, ctx: StateContext): CardState {
  const memory_state = ctx.fsrs_next_states?.again.memory ?? null;
  const again_delay = ctx.steps.again_delay_secs_learn();
  if (again_delay !== null) {
    return {
      kind: "Learning",
      remaining_steps: ctx.steps.remaining_for_failed(),
      scheduled_secs: again_delay,
      elapsed_secs: 0,
      memory_state,
    };
  } else {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    let interval: number;
    let short_term: boolean;
    const states = ctx.fsrs_next_states;
    if (states !== null) {
      interval = states.again.interval;
      short_term =
        ctx.fsrs_allow_short_term &&
        (ctx.fsrs_short_term_with_steps_enabled || ctx.steps.is_empty()) &&
        states.again.interval < 0.5;
    } else {
      interval = f32(ctx.graduating_interval_good);
      short_term = false;
    }

    if (short_term) {
      return {
        kind: "Learning",
        remaining_steps: ctx.steps.remaining_for_failed(),
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        elapsed_secs: 0,
        memory_state,
      };
    } else {
      return {
        ...review_state_default(),
        scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
        ease_factor: ctx.initial_ease_factor,
        memory_state,
      };
    }
  }
}

function answer_hard(self: LearnState, ctx: StateContext): CardState {
  const memory_state = ctx.fsrs_next_states?.hard.memory ?? null;
  const hard_delay = ctx.steps.hard_delay_secs(self.remaining_steps);
  if (hard_delay !== null) {
    return {
      ...self,
      scheduled_secs: hard_delay,
      elapsed_secs: 0,
      memory_state,
    };
  } else {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    let interval: number;
    let short_term: boolean;
    const states = ctx.fsrs_next_states;
    if (states !== null) {
      interval = states.hard.interval;
      short_term =
        ctx.fsrs_allow_short_term &&
        (ctx.fsrs_short_term_with_steps_enabled || ctx.steps.is_empty()) &&
        states.hard.interval < 0.5;
    } else {
      interval = f32(ctx.graduating_interval_good);
      short_term = false;
    }

    if (short_term) {
      return {
        ...self,
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        elapsed_secs: 0,
        memory_state,
      };
    } else {
      return {
        ...review_state_default(),
        scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
        ease_factor: ctx.initial_ease_factor,
        memory_state,
      };
    }
  }
}

function answer_good(self: LearnState, ctx: StateContext): CardState {
  const memory_state = ctx.fsrs_next_states?.good.memory ?? null;
  const good_delay = ctx.steps.good_delay_secs(self.remaining_steps);
  if (good_delay !== null) {
    return {
      kind: "Learning",
      remaining_steps: ctx.steps.remaining_for_good(self.remaining_steps),
      scheduled_secs: good_delay,
      elapsed_secs: 0,
      memory_state,
    };
  } else {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    let interval: number;
    let short_term: boolean;
    const states = ctx.fsrs_next_states;
    if (states !== null) {
      interval = states.good.interval;
      short_term =
        ctx.fsrs_allow_short_term &&
        (ctx.fsrs_short_term_with_steps_enabled || ctx.steps.is_empty()) &&
        states.good.interval < 0.5;
    } else {
      interval = f32(ctx.graduating_interval_good);
      short_term = false;
    }

    if (short_term) {
      return {
        ...self,
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        elapsed_secs: 0,
        memory_state,
      };
    } else {
      return {
        ...review_state_default(),
        scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
        ease_factor: ctx.initial_ease_factor,
        memory_state,
      };
    }
  }
}

function answer_easy(_self: LearnState, ctx: StateContext): ReviewState {
  const [min, maximum] = ctx.min_and_max_review_intervals(1);
  let minimum = min;
  let interval: number;
  const states = ctx.fsrs_next_states;
  if (states !== null) {
    const good = ctx.with_review_fuzz(states.good.interval, minimum, maximum);
    minimum = good + 1;
    interval = as_u32(Math.max(round(states.easy.interval), 1.0));
  } else {
    interval = ctx.graduating_interval_easy;
  }
  return {
    ...review_state_default(),
    scheduled_days: ctx.with_review_fuzz(f32(interval), minimum, maximum),
    ease_factor: ctx.initial_ease_factor,
    memory_state: ctx.fsrs_next_states?.easy.memory ?? null,
  };
}
