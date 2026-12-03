// Property tests (docs/SPEC.md, "Testing strategy" layer 2).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { answerCard, getSchedulingStates, replay } from "../src/answering.js";
import { DEFAULT_SCHED_CONFIG as cfg } from "../src/types.js";
import type { CardSched, Rating, ReviewLog } from "../src/types.js";

type Gap = { kind: "due" } | { kind: "secs"; n: number } | { kind: "days"; n: number; secs: number };

const gapArb: fc.Arbitrary<Gap> = fc.oneof(
  fc.constant<Gap>({ kind: "due" }),
  fc.record({ kind: fc.constant("secs" as const), n: fc.integer({ min: 0, max: 3600 }) }),
  fc.record({
    kind: fc.constant("days" as const),
    n: fc.integer({ min: 0, max: 120 }),
    secs: fc.integer({ min: 0, max: 86_399 }),
  }),
);

const stepArb = fc.record({
  rating: fc.constantFrom<Rating>(1, 2, 3, 4),
  gap: gapArb,
  undo: fc.boolean(),
});

interface History {
  id: string;
  start: number;
  steps: { rating: Rating; gap: Gap; undo: boolean }[];
}

const historyArb: fc.Arbitrary<History> = fc.record({
  id: fc.uuid(),
  start: fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 0, 1) }),
  steps: fc.array(stepArb, { minLength: 1, maxLength: 25 }),
});

function newCard(id: string, start: number): CardSched {
  return {
    id,
    queue_state: "new",
    due: new Date(start),
    stability: null,
    difficulty: null,
    scheduled_days: 0,
    remaining_steps: 0,
    reps: 0,
    lapses: 0,
    leeched: false,
    last_review_at: null,
    new_position: 0,
  };
}

function advance(now: Date, card: CardSched, gap: Gap): Date {
  switch (gap.kind) {
    case "due":
      return new Date(Math.max(card.due.getTime(), now.getTime()));
    case "secs":
      return new Date(now.getTime() + gap.n * 1000);
    case "days":
      return new Date(now.getTime() + gap.n * 86_400_000 + gap.secs * 1000);
  }
}

/** Walk a random review history, calling `check` before every answer. */
function simulate(
  h: History,
  check: (card: CardSched, now: Date, rating: Rating) => void,
): { card: CardSched; logs: ReviewLog[] } {
  let card = newCard(h.id, h.start);
  let now = new Date(h.start);
  const logs: ReviewLog[] = [];
  h.steps.forEach((step, i) => {
    now = advance(now, card, step.gap);
    check(card, now, step.rating);
    const r = answerCard(card, step.rating, now, cfg);
    logs.push({ ...r.log, id: `${i}`, undone: false });
    card = r.card;
    if (step.undo) {
      logs[logs.length - 1]!.undone = true;
      card = r.log.state_before;
    }
  });
  return { card, logs };
}

const RUNS = { numRuns: 300 };

describe("scheduler invariants", () => {
  it("in Review: Hard < Good < Easy", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        simulate(h, (card, now) => {
          if (card.queue_state !== "review") return;
          const s = getSchedulingStates(card, now, cfg);
          if (s[4].scheduled_days >= cfg.max_interval) return;
          expect(s[2].scheduled_days).toBeLessThan(s[3].scheduled_days);
          expect(s[3].scheduled_days).toBeLessThan(s[4].scheduled_days);
        });
      }),
      RUNS,
    );
  });

  it("1 ≤ interval ≤ max_interval, S > 0, 1 ≤ D ≤ 10", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        simulate(h, (card, now) => {
          for (const next of Object.values(getSchedulingStates(card, now, cfg))) {
            if (next.queue_state === "review" || next.queue_state === "relearning") {
              expect(next.scheduled_days).toBeGreaterThanOrEqual(1);
              expect(next.scheduled_days).toBeLessThanOrEqual(cfg.max_interval);
            }
            expect(next.stability).not.toBeNull();
            expect(next.stability!).toBeGreaterThan(0);
            expect(next.difficulty!).toBeGreaterThanOrEqual(1);
            expect(next.difficulty!).toBeLessThanOrEqual(10);
            expect(next.due.getTime()).toBeGreaterThan(now.getTime());
          }
        });
      }),
      RUNS,
    );
  });

  it("same card and same reps → identical fuzz and result", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        simulate(h, (card, now, rating) => {
          expect(answerCard(card, rating, now, cfg)).toEqual(answerCard({ ...card }, rating, now, cfg));
        });
      }),
      RUNS,
    );
  });

  it("answerCard gives the same card as the matching getSchedulingStates entry", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        simulate(h, (card, now, rating) => {
          expect(answerCard(card, rating, now, cfg).card).toEqual(getSchedulingStates(card, now, cfg)[rating]);
        });
      }),
      RUNS,
    );
  });

  it("Good on the due day never shortens the interval", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        simulate(h, (card, now) => {
          if (card.queue_state !== "review" || now.getTime() !== card.due.getTime()) return;
          const good = getSchedulingStates(card, now, cfg)[3];
          expect(good.scheduled_days).toBeGreaterThanOrEqual(card.scheduled_days);
        });
      }),
      RUNS,
    );
  });

  it("replay(logs) rebuilds the current card", () => {
    fc.assert(
      fc.property(historyArb, (h) => {
        const { card, logs } = simulate(h, () => {});
        fc.pre(logs.some((l) => !l.undone));
        expect(replay(logs, cfg)).toEqual(card);
      }),
      RUNS,
    );
  });
});
