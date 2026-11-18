// Ported from Anki: rslib/src/scheduler/states/fuzz.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
// Not ported: the load balancer branch of `StateContext::with_review_fuzz` (no
// load balancer in the MVP) and `Collection::get_fuzz_delta` (FSRS add-on only).
import { as_u32, clamp, F32_MAX, f32, round } from "../rust.js";

/**
 * Describes a range of days for which a certain amount of fuzz is applied to
 * the new interval.
 */
interface FuzzRange {
  start: number;
  end: number;
  factor: number;
}

const FUZZ_RANGES: readonly FuzzRange[] = [
  { start: 2.5, end: 7.0, factor: f32(0.15) },
  { start: 7.0, end: 20.0, factor: f32(0.1) },
  { start: 20.0, end: F32_MAX, factor: f32(0.05) },
];

export function with_review_fuzz(
  fuzz_factor: number | null,
  interval: number,
  minimum: number,
  maximum: number,
): number {
  if (fuzz_factor !== null) {
    const [lower, upper] = constrained_fuzz_bounds(interval, minimum, maximum);
    return as_u32(Math.floor(f32(lower + f32(fuzz_factor * f32(1 + upper - lower)))));
  } else {
    return clamp(as_u32(round(interval)), minimum, maximum);
  }
}

/**
 * Return the minimum interval to use when fuzzing a review/reschedule
 * interval, based on the previously scheduled interval.
 */
export function minimum_review_fuzz_interval(
  interval: number,
  previous_interval: number,
  maximum_interval: number,
): number {
  const rounded = as_u32(round(interval));
  const [, upper] = constrained_fuzz_bounds(interval, 1, maximum_interval);

  if (rounded > previous_interval) {
    return previous_interval + 1;
  } else if (previous_interval <= upper) {
    // interval may not have grown much, but don't let fuzz reduce it
    return previous_interval;
  } else {
    // interval shrunk, possibly due to changed FSRS params or DR
    return 0;
  }
}

/**
 * Return the bounds of the fuzz range, respecting `minimum` and `maximum`.
 * Ensure the upper bound is larger than the lower bound, if `maximum` allows
 * it and it is larger than 1.
 */
export function constrained_fuzz_bounds(
  interval: number,
  minimum: number,
  maximum: number,
): [number, number] {
  minimum = Math.min(minimum, maximum);
  interval = clamp(interval, f32(minimum), f32(maximum));
  let [lower, upper] = fuzz_bounds(interval);

  // minimum <= maximum and lower <= upper are assumed
  // now ensure minimum <= lower <= upper <= maximum
  lower = clamp(lower, minimum, maximum);
  upper = clamp(upper, minimum, maximum);

  if (upper === lower && upper > 2 && upper < maximum) {
    upper = lower + 1;
  }

  return [lower, upper];
}

export function fuzz_bounds(interval: number): [number, number] {
  const delta = fuzz_delta(interval);
  return [as_u32(round(f32(interval - delta))), as_u32(round(f32(interval + delta)))];
}

/**
 * Return the amount of fuzz to apply to the interval in both directions.
 * Short intervals do not get fuzzed. All other intervals get fuzzed by 1 day
 * plus the number of its days in each defined fuzz range multiplied with the
 * given factor.
 */
function fuzz_delta(interval: number): number {
  if (interval < 2.5) {
    return 0.0;
  } else {
    return FUZZ_RANGES.reduce(
      (delta, range) =>
        f32(delta + f32(range.factor * Math.max(f32(Math.min(interval, range.end) - range.start), 0.0))),
      1.0,
    );
  }
}
