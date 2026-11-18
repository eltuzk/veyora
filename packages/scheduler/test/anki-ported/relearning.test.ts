// Ported from Anki: rslib/src/scheduler/states/relearning.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import type { NextStates } from "../../src/fsrs/next_states.js";
import { StateContext } from "../../src/states/mod.js";
import * as relearning from "../../src/states/relearning.js";
import type { RelearnState } from "../../src/states/relearning.js";
import { LearningSteps } from "../../src/states/steps.js";
import { expectKind } from "./helpers.js";

// defaults_for_testing: relearn_steps=[10.0min=600s], lapse_multiplier=0.0,
// minimum_lapse_interval=1, fuzz_factor=None (deterministic)
//   remaining_steps=1 → only relearn step (10min = 600s)
//   hard delay for single step = 150% of 600 = 900s
//   good_delay_secs(1) = None → only 1 step, no next step

function fsrs_states(again: number, hard: number, good: number, easy: number): NextStates {
  const mem = { stability: 4.0, difficulty: 5.0 };
  return {
    again: { memory: mem, interval: Math.fround(again) },
    hard: { memory: mem, interval: Math.fround(hard) },
    good: { memory: mem, interval: Math.fround(good) },
    easy: { memory: mem, interval: Math.fround(easy) },
  };
}

function relearn_state(): RelearnState {
  return {
    kind: "Relearning",
    learning: {
      kind: "Learning",
      remaining_steps: 1,
      scheduled_secs: 600,
      elapsed_secs: 0,
      memory_state: null,
    },
    review: {
      kind: "Review",
      scheduled_days: 3,
      elapsed_days: 3,
      ease_factor: 2.5,
      lapses: 1,
      leeched: false,
      memory_state: null,
    },
  };
}

it("again_stays_in_relearning", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // Again with active relearn steps → stays in RelearnState
  expect(states.again.kind).toBe("Relearning");
});

it("again_applies_lapse_penalty_to_review_interval", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = relearn_state(); // review.scheduled_days = 3
  const current_scheduled_days = state.review.scheduled_days;
  const states = relearning.next_states(state, ctx);
  // failing_review_interval: 3 * lapse_multiplier(0.0) = 0, clamped to
  // minimum_lapse_interval(1) → 1
  expect(current_scheduled_days).toBe(3);

  const relearn = expectKind(states.again, "Relearning");

  expect(relearn.review.scheduled_days, "lapse penalty should reduce scheduled_days from 3 to 1").toBe(
    1,
  );
});

it("again_with_no_steps_exits_to_review", () => {
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([]) });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // No relearn steps + no FSRS → exit relearning (self.review.into())
  expect(states.again.kind).toBe("Review");
});

it("hard_stays_in_relearning_and_keeps_same_step", () => {
  const ctx = StateContext.defaults_for_testing(); // relearn_steps=[10.0], remaining=1
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  const r = expectKind(states.hard, "Relearning");
  expect(r.learning.remaining_steps, "hard must keep current step (remaining=1), not reset or advance").toBe(
    1,
  );
});

it("hard_with_no_steps_exits_to_review", () => {
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([]) });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // No relearn steps + no FSRS → exit relearning
  expect(states.hard.kind).toBe("Review");
});

it("good_from_last_step_graduates_to_review", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = relearn_state(); // remaining_steps=1, only 1 relearn step → no next step
  const states = relearning.next_states(state, ctx);
  // Good from last (only) relearn step → graduate to Review (self.review.into())
  expect(states.good.kind).toBe("Review");
});

it("easy_always_graduates_to_review", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  expect(states.easy.kind).toBe("Review");
});

it("easy_interval_exceeds_current_scheduled_days", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = relearn_state(); // review.scheduled_days = 3
  const states = relearning.next_states(state, ctx);
  // SM-2: easy = scheduled_days + 1 = 4
  const r = expectKind(states.easy, "Review");
  expect(
    r.scheduled_days > state.review.scheduled_days,
    `easy interval (${r.scheduled_days}d) should exceed current scheduled_days (${state.review.scheduled_days}d)`,
  ).toBe(true);
  expect(r.scheduled_days).toBe(4);
});

it("again_fsrs_exits_to_review_with_algorithm_interval", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(2.0, 3.0, 5.0, 7.0),
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // SM-2 without steps gives self.review (scheduled_days=3); FSRS gives
  // again.interval=2
  const r = expectKind(states.again, "Review");
  expect(r.scheduled_days, "FSRS again should use algorithm interval (2d)").toBe(2);
});

it("again_fsrs_short_term_stays_in_relearning", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(0.2, 0.3, 0.4, 7.0),
    fsrs_allow_short_term: true,
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // interval=0.2 < 0.5, fsrs_allow_short_term=true, relearn_steps empty
  // → stays in Relearning with scheduled_secs = (0.2 * 86_400.0) as u32 = 17280
  const r = expectKind(states.again, "Relearning");
  expect(r.learning.scheduled_secs).toBe(17280);
});

it("hard_fsrs_exits_to_review_with_algorithm_interval", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(2.0, 3.0, 5.0, 7.0),
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // SM-2 without steps gives self.review (scheduled_days=3); FSRS gives
  // hard.interval=3
  const r = expectKind(states.hard, "Review");
  expect(r.scheduled_days, "FSRS hard should use algorithm interval (3d)").toBe(3);
});

it("hard_fsrs_short_term_stays_in_relearning", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(0.2, 0.3, 0.4, 7.0),
    fsrs_allow_short_term: true,
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // interval=0.3 < 0.5, fsrs_allow_short_term=true, relearn_steps empty
  // → stays in Relearning with scheduled_secs = (0.3 * 86_400.0) as u32 = 25920
  const r = expectKind(states.hard, "Relearning");
  expect(r.learning.scheduled_secs).toBe(25920);
});

it("good_fsrs_exits_to_review_with_algorithm_interval", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(2.0, 3.0, 5.0, 7.0),
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // SM-2 without steps gives self.review (scheduled_days=3); FSRS gives
  // good.interval=5
  const r = expectKind(states.good, "Review");
  expect(r.scheduled_days, "FSRS good should use algorithm interval (5d)").toBe(5);
});

it("good_fsrs_short_term_stays_in_relearning", () => {
  const ctx = StateContext.defaults_for_testing().with({
    relearn_steps: LearningSteps.new([]),
    fsrs_next_states: fsrs_states(0.2, 0.3, 0.4, 7.0),
    fsrs_allow_short_term: true,
  });
  const state = relearn_state();
  const states = relearning.next_states(state, ctx);
  // interval=0.4 < 0.5, fsrs_allow_short_term=true, relearn_steps empty
  // → stays in Relearning with scheduled_secs = (0.4 * 86_400.0) as u32 = 34560
  const r = expectKind(states.good, "Relearning");
  expect(r.learning.scheduled_secs).toBe(34560);
});

it("easy_fsrs_uses_algorithm_interval_not_plus_one", () => {
  const ctx = StateContext.defaults_for_testing().with({
    // easy.interval=7: clamped above good(3)+1=4 minimum → 7 days
    fsrs_next_states: fsrs_states(1.0, 2.0, 3.0, 7.0),
  });
  const state = relearn_state(); // review.scheduled_days = 3
  const states = relearning.next_states(state, ctx);
  // SM-2 would give 3 + 1 = 4 days; FSRS should give easy.interval = 7 days
  const r = expectKind(states.easy, "Review");
  expect(r.scheduled_days, "FSRS easy should use algorithm interval (7d), not scheduled_days+1 (4d)").toBe(
    7,
  );
});

// Multi-step relearning tests.
// Two relearn steps [5.0, 10.0]min: remaining=2 → first step, remaining=1 →
// last step.

function relearn_state_at_last_of_two_steps(): RelearnState {
  return {
    kind: "Relearning",
    learning: {
      kind: "Learning",
      remaining_steps: 1, // at the last step of two
      scheduled_secs: 600,
      elapsed_secs: 0,
      memory_state: null,
    },
    review: {
      kind: "Review",
      scheduled_days: 3,
      elapsed_days: 3,
      ease_factor: 2.5,
      lapses: 1,
      leeched: false,
      memory_state: null,
    },
  };
}

it("again_with_two_steps_resets_to_first_step", () => {
  // Card is at the last step (remaining=1). Again should jump back to the
  // first step (remaining=2), not stay at remaining=1.
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([5.0, 10.0]) });
  const state = relearn_state_at_last_of_two_steps();
  const states = relearning.next_states(state, ctx);
  const r = expectKind(states.again, "Relearning");
  expect(r.learning.remaining_steps, "again must reset to first step (remaining=2), not stay at remaining=1").toBe(
    2,
  );
});

it("hard_with_two_steps_keeps_same_remaining_steps", () => {
  // Hard should keep the card on the current step without advancing or resetting.
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([5.0, 10.0]) });
  const state = relearn_state_at_last_of_two_steps(); // remaining=1
  const states = relearning.next_states(state, ctx);
  const r = expectKind(states.hard, "Relearning");
  expect(r.learning.remaining_steps, "hard must keep current step (remaining=1), not reset or advance").toBe(
    1,
  );
});

it("good_from_non_last_step_stays_in_relearning", () => {
  // Card is at remaining=2 (first of two steps). Good advances to next step
  // but should NOT graduate to Review yet.
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([5.0, 10.0]) });
  const state: RelearnState = {
    ...relearn_state_at_last_of_two_steps(),
    learning: {
      ...relearn_state_at_last_of_two_steps().learning,
      remaining_steps: 2,
    },
  };
  const states = relearning.next_states(state, ctx);
  expect(states.good.kind, `good from non-last step must stay in Relearning, got: ${states.good.kind}`).toBe(
    "Relearning",
  );
});

it("good_from_non_last_step_advances_remaining_steps", () => {
  // Good must decrease remaining_steps by 1, not reset it.
  const ctx = StateContext.defaults_for_testing().with({ relearn_steps: LearningSteps.new([5.0, 10.0]) });
  const state: RelearnState = {
    ...relearn_state_at_last_of_two_steps(),
    learning: {
      ...relearn_state_at_last_of_two_steps().learning,
      remaining_steps: 2,
    },
  };
  const states = relearning.next_states(state, ctx);
  const r = expectKind(states.good, "Relearning");
  expect(r.learning.remaining_steps, "good must advance remaining_steps from 2 to 1, not reset or stay").toBe(1);
});
