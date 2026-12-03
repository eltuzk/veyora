import { DEFAULT_SCHED_CONFIG, getSchedulingStates } from "scheduler";
import type { CardDto } from "shared";
import { describe, expect, it } from "vitest";
import { answerLabels, formatSpan, toCardSched } from "../src/lib/sched.js";

const MIN = 60;
const DAY = 86_400;

describe("formatSpan", () => {
  it("uses Anki-style units", () => {
    expect(formatSpan(20)).toBe("<1m");
    expect(formatSpan(MIN)).toBe("1m");
    expect(formatSpan(10 * MIN)).toBe("10m");
    expect(formatSpan(5 * 3600)).toBe("5h");
    expect(formatSpan(1.5 * 3600)).toBe("1.5h");
    expect(formatSpan(DAY)).toBe("1d");
    expect(formatSpan(29 * DAY)).toBe("29d");
    expect(formatSpan(45 * DAY)).toBe("1.5mo");
    expect(formatSpan(400 * DAY)).toBe("1.1y");
  });
});

const newCard: CardDto = {
  id: "00000000-0000-4000-8000-000000000001",
  note_id: "00000000-0000-4000-8000-000000000002",
  template: "basic",
  queue_state: "new",
  due: "2026-12-03T03:00:00.000Z",
  stability: null,
  difficulty: null,
  scheduled_days: 0,
  remaining_steps: 0,
  reps: 0,
  lapses: 0,
  leeched: false,
  suspended: false,
  buried_until: null,
  last_review_at: null,
  new_position: 0,
};

describe("answerLabels", () => {
  const now = new Date("2026-12-03T10:00:00+07:00");

  it("new card: learning steps as time until due (with Anki's step fuzz), Easy in days", () => {
    const states = getSchedulingStates(toCardSched(newCard), now, DEFAULT_SCHED_CONFIG);
    const labels = answerLabels(newCard, now, DEFAULT_SCHED_CONFIG);
    for (const r of [1, 2, 3] as const) {
      expect(states[r].queue_state).toBe("learning");
      expect(labels[r]).toBe(formatSpan((states[r].due.getTime() - now.getTime()) / 1000));
    }
    expect(labels[1]).toBe("1m");
    expect(labels[3]).toMatch(/^1[0-3]m$/); // 10-minute step, fuzzed up to +25%
    expect(states[4].queue_state).toBe("review");
    expect(labels[4]).toBe(formatSpan(states[4].scheduled_days * DAY));
  });

  it("matches what the scheduler computes for a review card", () => {
    const reviewed: CardDto = {
      ...newCard,
      queue_state: "review",
      due: "2026-12-02T21:00:00.000Z",
      stability: 12,
      difficulty: 5,
      scheduled_days: 10,
      reps: 4,
      last_review_at: "2026-11-23T03:00:00.000Z",
    };
    const states = getSchedulingStates(toCardSched(reviewed), now, DEFAULT_SCHED_CONFIG);
    const labels = answerLabels(reviewed, now, DEFAULT_SCHED_CONFIG);
    for (const r of [2, 3, 4] as const) {
      expect(states[r].queue_state).toBe("review");
      expect(labels[r]).toBe(formatSpan(states[r].scheduled_days * DAY));
    }
    expect(labels[1]).toBe("10m"); // relearning step
  });
});
