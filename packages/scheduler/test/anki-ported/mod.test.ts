// Ported from Anki: rslib/src/scheduler/states/mod.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { expect, it } from "vitest";
import { StateContext } from "../../src/states/mod.js";

it("min_and_max_review_intervals", () => {
  const ctx = StateContext.defaults_for_testing();
  ctx.maximum_review_interval = 0;
  expect(ctx.min_and_max_review_intervals(0)).toEqual([1, 1]);
  expect(ctx.min_and_max_review_intervals(2)).toEqual([1, 1]);
  ctx.maximum_review_interval = 3;
  expect(ctx.min_and_max_review_intervals(0)).toEqual([1, 3]);
  expect(ctx.min_and_max_review_intervals(2)).toEqual([2, 3]);
  expect(ctx.min_and_max_review_intervals(4)).toEqual([3, 3]);
});
