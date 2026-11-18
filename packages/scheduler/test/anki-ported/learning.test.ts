// Ported from Anki: rslib/src/scheduler/states/learning.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import * as learning from "../../src/states/learning.js";
import type { LearnState } from "../../src/states/learning.js";
import { StateContext } from "../../src/states/mod.js";
import { LearningSteps } from "../../src/states/steps.js";
import { expectKind } from "./helpers.js";

// defaults_for_testing: steps=[1.0, 10.0]min, graduating_good=1day,
// graduating_easy=4days, fuzz_factor=None (deterministic)
//   remaining_steps=2 → first step  (1min = 60s)
//   remaining_steps=1 → last step  (10min = 600s)

function learn_state(remaining_steps: number): LearnState {
  return {
    kind: "Learning",
    remaining_steps,
    scheduled_secs: 60,
    elapsed_secs: 0,
    memory_state: null,
  };
}

it("again_on_any_step_resets_to_first_step", () => {
  // steps [1.0, 10.0]min: remaining=1 means last step (10min)
  // Again must jump all the way back to step 1 (1min), not just go back one.
  const ctx = StateContext.defaults_for_testing();
  for (const remaining of [1, 2]) {
    // remaining_steps = 1 or 2
    const state = learn_state(remaining);
    const states = learning.next_states(state, ctx);
    expect(states.again).toMatchObject({
      kind: "Learning",
      remaining_steps: 2, // reset to step 1 (1min), not stay at step 2 (10min)
      scheduled_secs: 60,
    });
  }
});

it("again_with_no_steps_graduates_to_review", () => {
  const ctx = StateContext.defaults_for_testing().with({ steps: LearningSteps.new([]) });
  expect(ctx.steps.is_empty(), "precondition: no steps configured").toBe(true);
  // remaining_steps is irrelevant here: with no steps configured,
  // again_delay_secs_learn() always returns None regardless of position.
  const state = learn_state(0);
  const states = learning.next_states(state, ctx);
  // No steps → Again graduates directly to Review using graduating_interval_good
  // (1 day)
  expect(states.again).toMatchObject({ kind: "Review", scheduled_days: 1 });
});

it("hard_any_step_stays_on_same_step", () => {
  const ctx = StateContext.defaults_for_testing();

  // On first step (remaining=2): hard delay = avg(60+600)/2 = 330s, stays at step
  // 1
  let state = learn_state(2); // first step (means step 1 of 2)
  let states = learning.next_states(state, ctx);
  expect(states.hard).toMatchObject({
    kind: "Learning",
    remaining_steps: 2, // stays on step 1
    scheduled_secs: 330,
  });

  // On last step (remaining=1): hard delay = 600s (same step), stays at step 2
  state = learn_state(1); // last step (means step 2 of 2)
  states = learning.next_states(state, ctx);
  expect(states.hard).toMatchObject({
    kind: "Learning",
    remaining_steps: 1, // stays on step 2
    scheduled_secs: 600,
  });
});

it("hard_with_no_steps_graduates_to_review", () => {
  const ctx = StateContext.defaults_for_testing().with({ steps: LearningSteps.new([]) });
  expect(ctx.steps.is_empty(), "precondition: no steps configured").toBe(true);
  // remaining_steps is irrelevant: hard_delay_secs() returns None whenever steps
  // is empty.
  const state = learn_state(1);
  const states = learning.next_states(state, ctx);
  // No steps → Hard graduates to Review using graduating_interval_good (1 day)
  expect(states.hard).toMatchObject({ kind: "Review", scheduled_days: 1 });
});

it("good_on_first_step_advances_to_next_step", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = learn_state(2); // first step (means step 1 of 2)
  const states = learning.next_states(state, ctx);
  // Good advances remaining_steps from 2 to 1, next delay = 600s (10min)
  expect(states.good).toMatchObject({
    kind: "Learning",
    remaining_steps: 1, // advances to step 2 of 2
    scheduled_secs: 600,
  });
});

it("good_on_last_step_advances_to_review", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = learn_state(1); // last step (means step 2 of 2)
  const states = learning.next_states(state, ctx);
  // Good from last step → Review with graduating_interval_good = 1 day
  expect(states.good).toMatchObject({ kind: "Review", scheduled_days: 1 });
});

it("easy_always_graduates_to_review", () => {
  const ctx = StateContext.defaults_for_testing();
  for (const remaining of [1, 2]) {
    // remaining_steps = 1 or 2
    const state = learn_state(remaining);
    const states = learning.next_states(state, ctx);
    expect(
      states.easy.kind,
      `Easy with remaining_steps=${remaining} should always graduate to Review`,
    ).toBe("Review");
  }
});

it("easy_interval_is_longer_than_good", () => {
  const ctx = StateContext.defaults_for_testing();
  const state = learn_state(1); // last step so Good also graduates
  const states = learning.next_states(state, ctx);
  const easy_days = expectKind(states.easy, "Review").scheduled_days;
  const good_days = expectKind(states.good, "Review").scheduled_days;
  // graduating_interval_easy=4 > graduating_interval_good=1
  expect(
    easy_days > good_days,
    `easy interval (${easy_days}d) should exceed good interval (${good_days}d)`,
  ).toBe(true);
});
