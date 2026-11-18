// Ported from Anki: rslib/src/scheduler/states/fuzz.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import { constrained_fuzz_bounds, minimum_review_fuzz_interval } from "../../src/states/fuzz.js";
import { StateContext } from "../../src/states/mod.js";

it("with_review_fuzz", () => {
  const ctx = StateContext.defaults_for_testing();

  // no fuzz
  expect(ctx.with_review_fuzz(1.5, 1, 100)).toBe(2);
  expect(ctx.with_review_fuzz(0.1, 1, 100)).toBe(1);
  expect(ctx.with_review_fuzz(101.0, 1, 100)).toBe(100);

  const assert_lower_middle_upper = (
    interval: number,
    minimum: number,
    maximum: number,
    lower: number,
    middle: number,
    upper: number,
  ) => {
    ctx.fuzz_factor = 0.0;
    expect(ctx.with_review_fuzz(interval, minimum, maximum)).toBe(lower);
    ctx.fuzz_factor = 0.5;
    expect(ctx.with_review_fuzz(interval, minimum, maximum)).toBe(middle);
    ctx.fuzz_factor = Math.fround(0.99);
    expect(ctx.with_review_fuzz(interval, minimum, maximum)).toBe(upper);
  };

  // no fuzzing for an interval of 1-2.49
  assert_lower_middle_upper(1.0, 1, 1000, 1, 1, 1);
  assert_lower_middle_upper(Math.fround(2.49), 1, 1000, 2, 2, 2);

  // 1 day for intervals >= 2.5
  assert_lower_middle_upper(2.5, 1, 1000, 2, 3, 4);
  // ... plus 0.15 for every day in the range 2.5-7
  assert_lower_middle_upper(7.0, 1, 1000, 5, 7, 9);
  // ... plus 0.1 for every day in the range 7-20
  assert_lower_middle_upper(17.0, 1, 1000, 14, 17, 20);
  // ... plus 0.05 for every day above 20
  assert_lower_middle_upper(37.0, 1, 1000, 33, 37, 41);

  // ensure fuzz range of at least 2, if allowed
  assert_lower_middle_upper(2.0, 2, 1000, 2, 2, 2);
  assert_lower_middle_upper(2.0, 3, 1000, 3, 4, 4);
  assert_lower_middle_upper(2.0, 3, 3, 3, 3, 3);

  // fuzz range transitions
  assert_lower_middle_upper(Math.fround(6.9), 3, 1000, 5, 7, 9);
  assert_lower_middle_upper(7.0, 3, 1000, 5, 7, 9);
  assert_lower_middle_upper(Math.fround(7.1), 3, 1000, 5, 7, 9);
  assert_lower_middle_upper(Math.fround(19.9), 3, 1000, 17, 20, 23);
  assert_lower_middle_upper(20.0, 3, 1000, 17, 20, 23);
  assert_lower_middle_upper(Math.fround(20.1), 3, 1000, 17, 20, 23);

  // respect limits and preserve uniform distribution of valid intervals
  assert_lower_middle_upper(100.0, 101, 1000, 101, 105, 108);
  assert_lower_middle_upper(100.0, 1, 99, 92, 96, 99);
  assert_lower_middle_upper(100.0, 97, 103, 97, 100, 103);
});

it("invalid_values_will_not_panic", () => {
  constrained_fuzz_bounds(1.0, 3, 2);
});

it("minimum_review_fuzz_interval_preserves_previous_only_within_range", () => {
  expect(minimum_review_fuzz_interval(Math.fround(2.7269483), 4, 36500)).toBe(4);
  expect(minimum_review_fuzz_interval(Math.fround(2.7269483), 5, 36500)).toBe(0);
  expect(minimum_review_fuzz_interval(Math.fround(4.591988), 4, 36500)).toBe(5);
});
