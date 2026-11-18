// Layer 1 tests (docs/SPEC.md, "Testing strategy" layer 3).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeNextStates, DEFAULT_WEIGHTS, makeAlgorithm, next_interval_raw } from "../src/fsrs/next_states.js";

describe("first rating from a new card (ts-fsrs 6.0.0, default weights)", () => {
  const states = computeNextStates(null, 0, 0.9);
  // Table from docs/SPEC.md: S, D, interval after one rating, tolerance 0.01.
  it.each([
    ["again", 0.21, 6.41, 1],
    ["hard", 1.29, 5.11, 1],
    ["good", 2.31, 2.12, 2],
    ["easy", 8.3, 1.0, 8],
  ] as const)("%s", (key, s, d, days) => {
    const { memory, interval } = states[key];
    expect(Math.abs(memory.stability - s)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(memory.difficulty - d)).toBeLessThanOrEqual(0.01);
    expect(Math.max(Math.round(interval), 1)).toBe(days);
  });

  it("intervals are raw floats, not rounded", () => {
    expect(Number.isInteger(states.good.interval)).toBe(false);
  });
});

describe("next_interval_raw", () => {
  const algo = makeAlgorithm(DEFAULT_WEIGHTS);

  it("S = 3.3 keeps its fraction (ts-fsrs next_interval gives 3)", () => {
    const raw = next_interval_raw(3.3, 0.9, DEFAULT_WEIGHTS);
    expect(raw).not.toBe(3);
    expect(Math.round(raw)).toBe(algo.next_interval(3.3, 0.9));
  });

  it("rounded raw interval equals ts-fsrs next_interval", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 30_000, noNaN: true }),
        fc.double({ min: 0.7, max: 0.97, noNaN: true }),
        (s, dr) => {
          const raw = next_interval_raw(s, dr, DEFAULT_WEIGHTS);
          // ts-fsrs rounds its decay factor to 8 decimals; skip values within
          // float noise of a .5 boundary where the two can legitimately differ.
          fc.pre(Math.abs((raw % 1) - 0.5) > 1e-4);
          // fsrs-rs (and so Anki) clamps the interval to S_MAX = 36500; ts-fsrs does not.
          expect(Math.max(Math.round(raw), 1)).toBe(Math.min(algo.next_interval(s, dr), 36500));
        },
      ),
      { numRuns: 2000 },
    );
  });
});
