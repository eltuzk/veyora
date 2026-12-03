// Ported from Anki: rslib/src/scheduler/states/steps.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import { DAY, LearningSteps, maybe_round_in_days } from "../../src/states/steps.js";

function assert_delay_secs(
  stepsIn: number[],
  remaining: number,
  again_delay: number | null,
  hard_delay: number | null,
  good_delay: number | null,
) {
  const steps = LearningSteps.new(stepsIn);
  expect(steps.again_delay_secs_learn()).toBe(again_delay);
  expect(steps.hard_delay_secs(remaining)).toBe(hard_delay);
  expect(steps.good_delay_secs(remaining)).toBe(good_delay);
}

it("delay_secs", () => {
  // if no other step, hard delay is 50% above again secs
  assert_delay_secs([10.0], 1, 600, 900, null);
  // but at most one day more than again secs
  assert_delay_secs([Math.fround(Math.floor((3 * DAY) / 60))], 1, 3 * DAY, 4 * DAY, null);

  assert_delay_secs([1.0, 10.0], 2, 60, 330, 600);
  assert_delay_secs([1.0, 10.0], 1, 60, 600, null);

  assert_delay_secs([1.0, 10.0, 100.0], 3, 60, 330, 600);
  assert_delay_secs([1.0, 10.0, 100.0], 2, 60, 600, 6000);
  assert_delay_secs([1.0, 10.0, 100.0], 1, 60, 6000, null);
});

it("rounding_days", () => {
  expect(maybe_round_in_days(DAY - 1)).toBe(DAY - 1);
  expect(maybe_round_in_days(Math.trunc(Math.fround(1.5 * DAY)))).toBe(2 * DAY);
});
