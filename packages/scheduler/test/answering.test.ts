import { describe, expect, it } from "vitest";
import { answerCard, fsrsElapsedDays, getSchedulingStates, nextInterval, replay } from "../src/answering.js";
import { dayIndex } from "../src/day.js";
import { DEFAULT_SCHED_CONFIG as cfg } from "../src/types.js";
import type { CardSched, ReviewLog } from "../src/types.js";

const T0 = new Date("2026-11-18T09:00:00+07:00");

function newCard(id = "00000000-0000-4000-8000-000000000001"): CardSched {
  return {
    id,
    queue_state: "new",
    due: T0,
    stability: null,
    difficulty: null,
    scheduled_days: 0,
    remaining_steps: 0,
    reps: 0,
    lapses: 0,
    leeched: false,
    last_review_at: null,
    new_position: 5,
  };
}

const minutes = (n: number) => n * 60_000;
/** Seconds until due, for intraday learning steps (fails if it is a day interval). */
function intervalSecs(card: CardSched, now: Date): number {
  const i = nextInterval(card, now, cfg);
  if (i.kind !== "InSecs") throw new Error(`expected seconds, got ${JSON.stringify(i)}`);
  return i.secs;
}

describe("new card", () => {
  it("Again → first learning step (1 min, fuzz at most +25%)", () => {
    const { card } = answerCard(newCard(), 1, T0, cfg);
    expect(card.queue_state).toBe("learning");
    expect(card.remaining_steps).toBe(2);
    const secs = intervalSecs(card, T0);
    expect(secs).toBeGreaterThanOrEqual(60);
    expect(secs).toBeLessThan(75);
  });

  it("Good → second step (10 min), Hard → 5.5 min", () => {
    const s = getSchedulingStates(newCard(), T0, cfg);
    expect(s[3].queue_state).toBe("learning");
    expect(s[3].remaining_steps).toBe(1);
    expect(intervalSecs(s[3], T0)).toBeGreaterThanOrEqual(600);
    expect(intervalSecs(s[3], T0)).toBeLessThan(750);
    expect(intervalSecs(s[2], T0)).toBeGreaterThanOrEqual(330);
  });

  it("Easy → review, FSRS-6 first-rating memory state", () => {
    const { card } = answerCard(newCard(), 4, T0, cfg);
    expect(card.queue_state).toBe("review");
    expect(card.stability).toBeCloseTo(8.2956, 3);
    expect(card.difficulty).toBe(1);
    // raw interval 8.30 → fuzz range 7..10
    expect(card.scheduled_days).toBeGreaterThanOrEqual(7);
    expect(card.scheduled_days).toBeLessThanOrEqual(10);
    expect(dayIndex(card.due, cfg) - dayIndex(T0, cfg)).toBe(card.scheduled_days);
  });

  it("graduates after Good, Good", () => {
    let card = answerCard(newCard(), 3, T0, cfg).card;
    card = answerCard(card, 3, new Date(T0.getTime() + minutes(11)), cfg).card;
    expect(card.queue_state).toBe("review");
    expect(card.reps).toBe(2);
    expect(card.scheduled_days).toBeGreaterThanOrEqual(1);
  });
});

describe("review card", () => {
  const review: CardSched = {
    ...newCard(),
    queue_state: "review",
    stability: 10,
    difficulty: 5,
    scheduled_days: 10,
    reps: 5,
    lapses: 7,
    last_review_at: new Date(T0.getTime() - 10 * 86_400_000),
    due: T0,
  };

  it("Again → relearning, lapse counted, leech at threshold 8", () => {
    const { card } = answerCard(review, 1, T0, cfg);
    expect(card.queue_state).toBe("relearning");
    expect(card.lapses).toBe(8);
    expect(card.leeched).toBe(true);
    expect(card.remaining_steps).toBe(1);
    expect(intervalSecs(card, T0)).toBeGreaterThanOrEqual(600);
  });

  it("Hard < Good < Easy", () => {
    const s = getSchedulingStates(review, T0, cfg);
    expect(s[2].scheduled_days).toBeLessThan(s[3].scheduled_days);
    expect(s[3].scheduled_days).toBeLessThan(s[4].scheduled_days);
  });

  it("is deterministic and the log carries before/after", () => {
    const a = answerCard(review, 3, T0, cfg);
    const b = answerCard(review, 3, T0, cfg);
    expect(a).toEqual(b);
    expect(a.log.state_before).toEqual(review);
    expect(a.log.state_after).toEqual(a.card);
    expect(a.log.elapsed_days).toBe(10);
  });
});

describe("elapsed days follow the 04:00 rollover, not 24h", () => {
  const card = (last: string): CardSched => ({ ...newCard(), last_review_at: new Date(last) });
  it("03:59 → 04:01 is one day", () => {
    expect(fsrsElapsedDays(card("2026-11-18T03:59:00+07:00"), new Date("2026-11-18T04:01:00+07:00"), cfg)).toBe(1);
  });
  it("04:01 → 23:00 is zero days", () => {
    expect(fsrsElapsedDays(card("2026-11-18T04:01:00+07:00"), new Date("2026-11-18T23:00:00+07:00"), cfg)).toBe(0);
  });
});

describe("replay", () => {
  it("rebuilds the card and skips undone reviews", () => {
    let card = newCard();
    const logs: ReviewLog[] = [];
    let now = T0;
    for (const [i, rating] of ([3, 3, 1, 3, 4] as const).entries()) {
      const r = answerCard(card, rating, now, cfg);
      logs.push({ ...r.log, id: `log-${i}`, undone: false });
      card = r.card;
      now = new Date(Math.max(card.due.getTime(), now.getTime()) + minutes(1));
    }
    // undo the last answer
    logs[logs.length - 1]!.undone = true;
    card = logs[logs.length - 1]!.state_before;
    expect(replay(logs, cfg)).toEqual(card);
  });

  it("throws without reviews", () => {
    expect(() => replay([], cfg)).toThrow();
  });
});

describe("review fixes", () => {
  const review: CardSched = {
    ...newCard(),
    queue_state: "review",
    stability: 10,
    difficulty: 5,
    scheduled_days: 10,
    reps: 5,
    last_review_at: new Date(T0.getTime() - 10 * 86_400_000),
    due: T0,
  };

  it("empty fsrs_weights means the default weights", () => {
    const withEmpty = answerCard(newCard(), 4, T0, { ...cfg, fsrs_weights: [] });
    expect(withEmpty.card).toEqual(answerCard(newCard(), 4, T0, cfg).card);
  });

  it("button interval for a review card is in days, even late in the evening", () => {
    const evening = new Date("2026-11-18T20:00:00+07:00");
    const s = getSchedulingStates({ ...review, due: evening }, evening, cfg);
    for (const r of [2, 3, 4] as const) {
      expect(nextInterval(s[r], evening, cfg)).toEqual({ kind: "InDays", days: s[r].scheduled_days });
    }
  });

  it("a learning step that crosses the rollover is shown in days", () => {
    const late = new Date("2026-11-19T03:55:00+07:00");
    const card = answerCard(newCard(), 3, late, cfg).card; // 10 min step, rollover in 5 min
    expect(nextInterval(card, late, cfg)).toEqual({ kind: "InDays", days: 1 });
  });

  it("replay returns the original state when every review was undone", () => {
    const r = answerCard(newCard(), 3, T0, cfg);
    expect(replay([{ ...r.log, id: "1", undone: true }], cfg)).toEqual(newCard());
  });

  it("refuses to schedule a non-new card with no memory state", () => {
    expect(() => getSchedulingStates({ ...review, stability: null, difficulty: null }, T0, cfg)).toThrow(
      /no FSRS memory state/,
    );
  });

  it("the log does not change when the caller mutates the cards", () => {
    const before = { ...review };
    const r = answerCard(before, 3, T0, cfg);
    before.reps = 99;
    r.card.reps = 99;
    expect(r.log.state_before.reps).toBe(5);
    expect(r.log.state_after.reps).toBe(6);
  });
});
