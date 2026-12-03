import { describe, expect, it } from "vitest";
import { dayIndex, dayIndexToDate, dayStart } from "../src/day.js";
import { buildStudyQueue, siblingsToBury } from "../src/queue/index.js";
import type { QueueCard } from "../src/queue/index.js";
import { DEFAULT_SCHED_CONFIG as cfg } from "../src/types.js";

const NOW = new Date("2026-11-18T20:00:00+07:00");
const today = dayIndex(NOW, cfg);

let n = 0;
function card(over: Partial<QueueCard>): QueueCard {
  n++;
  return {
    id: `c${n}`,
    note_id: `n${n}`,
    queue_state: "new",
    due: NOW,
    stability: null,
    difficulty: null,
    scheduled_days: 0,
    remaining_steps: 0,
    reps: 0,
    lapses: 0,
    leeched: false,
    last_review_at: null,
    new_position: n,
    suspended: false,
    buried_until: null,
    ...over,
  };
}

describe("buildStudyQueue", () => {
  it("orders learning, then reviews by due, then new by position", () => {
    const learnDue = card({ queue_state: "learning", due: new Date(NOW.getTime() - 60_000) });
    const learnLater = card({ queue_state: "relearning", due: new Date(NOW.getTime() + 600_000) });
    const revOld = card({ queue_state: "review", due: dayStart(today - 3, cfg) });
    const revToday = card({ queue_state: "review", due: dayStart(today, cfg) });
    const revTomorrow = card({ queue_state: "review", due: dayStart(today + 1, cfg) });
    const new2 = card({ new_position: 2 });
    const new1 = card({ new_position: 1 });
    const q = buildStudyQueue([new2, revToday, learnLater, revTomorrow, new1, revOld, learnDue], NOW, cfg, {
      reviews: 0,
      newCards: 0,
    });
    expect(q.ordered.map((c) => c.id)).toEqual([learnDue, revOld, revToday, new1, new2].map((c) => c.id));
    expect(q.nextLearningDue).toBeNull();
  });

  it("applies the daily limits minus what was done today", () => {
    const reviews = Array.from({ length: 5 }, () => card({ queue_state: "review", due: dayStart(today, cfg) }));
    const news = Array.from({ length: 5 }, () => card({}));
    const q = buildStudyQueue([...reviews, ...news], NOW, { ...cfg, reviews_per_day: 4, new_per_day: 3 }, {
      reviews: 1,
      newCards: 3,
    });
    expect(q.review).toHaveLength(3);
    expect(q.new).toHaveLength(0);
  });

  it("skips suspended and buried cards; a burial ends the next day", () => {
    const suspended = card({ suspended: true });
    const buried = card({ buried_until: dayIndexToDate(today + 1) });
    const burialOver = card({ buried_until: dayIndexToDate(today) });
    const q = buildStudyQueue([suspended, buried, burialOver], NOW, cfg, { reviews: 0, newCards: 0 });
    expect(q.ordered.map((c) => c.id)).toEqual([burialOver.id]);
  });

  it("counts down to the next learning card when nothing is due", () => {
    const later = new Date(NOW.getTime() + 300_000);
    const q = buildStudyQueue([card({ queue_state: "learning", due: later })], NOW, cfg, { reviews: 0, newCards: 0 });
    expect(q.ordered).toHaveLength(0);
    expect(q.nextLearningDue).toEqual(later);
  });
});

describe("countdown across the rollover", () => {
  it("includes a learning card due at the start of tomorrow", () => {
    const at0356 = new Date("2026-11-19T03:56:00+07:00");
    const tomorrow0400 = dayStart(dayIndex(at0356, cfg) + 1, cfg);
    const q = buildStudyQueue([card({ queue_state: "learning", due: tomorrow0400 })], at0356, cfg, {
      reviews: 0,
      newCards: 0,
    });
    expect(q.nextLearningDue).toEqual(tomorrow0400);
  });
});

describe("siblingsToBury", () => {
  it("buries new/review siblings of the same note until tomorrow", () => {
    const a = card({ note_id: "same" });
    const newSib = card({ note_id: "same" });
    const reviewSib = card({ note_id: "same", queue_state: "review" });
    const learningSib = card({ note_id: "same", queue_state: "learning" });
    const other = card({ note_id: "other" });
    const r = siblingsToBury(a, [a, newSib, reviewSib, learningSib, other], NOW, cfg);
    expect(r.ids.sort()).toEqual([newSib.id, reviewSib.id].sort());
    expect(r.buried_until).toBe(dayIndexToDate(today + 1));
  });
});
