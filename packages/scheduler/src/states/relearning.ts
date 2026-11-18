// Ported from Anki: rslib/src/scheduler/states/relearning.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { as_u32, f32, round } from "../rust.js";
import type { IntervalKind } from "./interval_kind.js";
import * as learning from "./learning.js";
import type { LearnState } from "./learning.js";
import type { CardState, RevlogReviewKind, SchedulingStates, StateContext } from "./mod.js";
import { failing_review_interval } from "./review.js";
import type { ReviewState } from "./review.js";

export interface RelearnState {
  kind: "Relearning";
  learning: LearnState;
  review: ReviewState;
}

export function interval_kind(self: RelearnState): IntervalKind {
  return learning.interval_kind(self.learning);
}

export function revlog_kind(_self: RelearnState): RevlogReviewKind {
  return "Relearning";
}

export function next_states(self: RelearnState, ctx: StateContext): SchedulingStates {
  return {
    current: self,
    again: answer_again(self, ctx),
    hard: answer_hard(self, ctx),
    good: answer_good(self, ctx),
    easy: answer_easy(self, ctx),
  };
}

function answer_again(self: RelearnState, ctx: StateContext): CardState {
  const [scheduled_days, memory_state] = failing_review_interval(self.review, ctx);
  const again_delay = ctx.relearn_steps.again_delay_secs_learn();
  const states = ctx.fsrs_next_states;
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
      review: {
        ...self.review,
        scheduled_days: as_u32(Math.max(round(scheduled_days), 1.0)),
        elapsed_days: 0,
        memory_state,
      },
    };
  } else if (states !== null) {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    const interval = states.again.interval;
    const again_review: ReviewState = {
      ...self.review,
      scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
      memory_state,
    };
    const again_relearn: RelearnState = {
      kind: "Relearning",
      learning: {
        kind: "Learning",
        remaining_steps: ctx.relearn_steps.remaining_for_failed(),
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        elapsed_secs: 0,
        memory_state,
      },
      review: again_review,
    };
    if (
      ctx.fsrs_allow_short_term &&
      (ctx.fsrs_short_term_with_steps_enabled || ctx.relearn_steps.is_empty()) &&
      interval < 0.5
    ) {
      return again_relearn;
    } else {
      return again_review;
    }
  } else {
    return self.review;
  }
}

function answer_hard(self: RelearnState, ctx: StateContext): CardState {
  const memory_state = ctx.fsrs_next_states?.hard.memory ?? null;
  const hard_delay = ctx.relearn_steps.hard_delay_secs(self.learning.remaining_steps);
  const states = ctx.fsrs_next_states;
  if (hard_delay !== null) {
    return {
      kind: "Relearning",
      learning: {
        ...self.learning,
        scheduled_secs: hard_delay,
        memory_state,
      },
      review: {
        ...self.review,
        elapsed_days: 0,
        memory_state,
      },
    };
  } else if (states !== null) {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    const interval = states.hard.interval;
    const hard_review: ReviewState = {
      ...self.review,
      scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
      memory_state,
    };
    const hard_relearn: RelearnState = {
      kind: "Relearning",
      learning: {
        ...self.learning,
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        memory_state,
      },
      review: hard_review,
    };
    if (
      ctx.fsrs_allow_short_term &&
      (ctx.fsrs_short_term_with_steps_enabled || ctx.relearn_steps.is_empty()) &&
      interval < 0.5
    ) {
      return hard_relearn;
    } else {
      return hard_review;
    }
  } else {
    return self.review;
  }
}

function answer_good(self: RelearnState, ctx: StateContext): CardState {
  const memory_state = ctx.fsrs_next_states?.good.memory ?? null;
  const good_delay = ctx.relearn_steps.good_delay_secs(self.learning.remaining_steps);
  const states = ctx.fsrs_next_states;
  if (good_delay !== null) {
    return {
      kind: "Relearning",
      learning: {
        kind: "Learning",
        scheduled_secs: good_delay,
        remaining_steps: ctx.relearn_steps.remaining_for_good(self.learning.remaining_steps),
        elapsed_secs: 0,
        memory_state,
      },
      review: {
        ...self.review,
        elapsed_days: 0,
        memory_state,
      },
    };
  } else if (states !== null) {
    const [minimum, maximum] = ctx.min_and_max_review_intervals(1);
    const interval = states.good.interval;
    const good_review: ReviewState = {
      ...self.review,
      scheduled_days: ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum),
      memory_state,
    };
    const good_relearn: RelearnState = {
      kind: "Relearning",
      learning: {
        ...self.learning,
        scheduled_secs: as_u32(f32(interval * 86_400.0)),
        remaining_steps: ctx.relearn_steps.remaining_for_good(self.learning.remaining_steps),
        memory_state,
      },
      review: good_review,
    };
    if (
      ctx.fsrs_allow_short_term &&
      (ctx.fsrs_short_term_with_steps_enabled || ctx.relearn_steps.is_empty()) &&
      interval < 0.5
    ) {
      return good_relearn;
    } else {
      return good_review;
    }
  } else {
    return self.review;
  }
}

function answer_easy(self: RelearnState, ctx: StateContext): ReviewState {
  let scheduled_days: number;
  const states = ctx.fsrs_next_states;
  if (states !== null) {
    const [min, maximum] = ctx.min_and_max_review_intervals(1);
    let minimum = min;
    const good = ctx.with_review_fuzz(states.good.interval, minimum, maximum);
    minimum = good + 1;
    const interval = states.easy.interval;
    scheduled_days = ctx.with_review_fuzz(Math.max(round(interval), 1.0), minimum, maximum);
  } else {
    scheduled_days = self.review.scheduled_days + 1;
  }
  return {
    ...self.review,
    scheduled_days,
    elapsed_days: 0,
    memory_state: ctx.fsrs_next_states?.easy.memory ?? null,
  };
}
