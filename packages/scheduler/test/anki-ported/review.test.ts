// Ported from Anki: rslib/src/scheduler/states/review.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import { StateContext } from "../../src/states/mod.js";
import { leech_threshold_met, passing_review_intervals } from "../../src/states/review.js";
import type { ReviewState } from "../../src/states/review.js";

it("leech_threshold", () => {
  expect(leech_threshold_met(0, 3)).toBe(false);
  expect(leech_threshold_met(1, 3)).toBe(false);
  expect(leech_threshold_met(2, 3)).toBe(false);
  expect(leech_threshold_met(3, 3)).toBe(true);
  expect(leech_threshold_met(4, 3)).toBe(false);
  expect(leech_threshold_met(5, 3)).toBe(true);
  expect(leech_threshold_met(6, 3)).toBe(false);
  expect(leech_threshold_met(7, 3)).toBe(true);

  expect(leech_threshold_met(7, 8)).toBe(false);
  expect(leech_threshold_met(8, 8)).toBe(true);
  expect(leech_threshold_met(9, 8)).toBe(false);
  expect(leech_threshold_met(10, 8)).toBe(false);
  expect(leech_threshold_met(11, 8)).toBe(false);
  expect(leech_threshold_met(12, 8)).toBe(true);
  expect(leech_threshold_met(13, 8)).toBe(false);

  // 0 means off
  expect(leech_threshold_met(0, 0)).toBe(false);

  // no div by zero; half of 1 is 1
  expect(leech_threshold_met(0, 1)).toBe(false);
  expect(leech_threshold_met(1, 1)).toBe(true);
  expect(leech_threshold_met(2, 1)).toBe(true);
  expect(leech_threshold_met(3, 1)).toBe(true);
});

it("extreme_multiplier_fuzz", () => {
  const ctx = StateContext.defaults_for_testing();
  // our calculations should work correctly with a low ease or non-default
  // multiplier
  const state: ReviewState = {
    kind: "Review",
    scheduled_days: 1,
    elapsed_days: 1,
    ease_factor: Math.fround(1.3),
    lapses: 0,
    leeched: false,
    memory_state: null,
  };
  ctx.fuzz_factor = 0.0;
  expect(passing_review_intervals(state, ctx)).toEqual([2, 3, 4]);

  // this is a silly multiplier, but it shouldn't underflow
  ctx.interval_multiplier = Math.fround(0.1);
  expect(passing_review_intervals(state, ctx)).toEqual([2, 3, 4]);
  ctx.fuzz_factor = Math.fround(0.99);
  expect(passing_review_intervals(state, ctx)).toEqual([2, 4, 6]);

  // maximum must be respected no matter what
  ctx.interval_multiplier = 10.0;
  ctx.maximum_review_interval = 5;
  expect(passing_review_intervals(state, ctx)).toEqual([5, 5, 5]);
});

it("low_hard_multiplier_does_not_pull_good_down", () => {
  const ctx = StateContext.defaults_for_testing();
  // our calculations should work correctly with a low ease or non-default
  // multiplier
  ctx.hard_multiplier = Math.fround(0.1);
  const state: ReviewState = {
    kind: "Review",
    scheduled_days: 2,
    elapsed_days: 2,
    ease_factor: Math.fround(1.3),
    lapses: 0,
    leeched: false,
    memory_state: null,
  };
  ctx.fuzz_factor = 0.0;
  expect(passing_review_intervals(state, ctx)).toEqual([1, 3, 4]);
});
