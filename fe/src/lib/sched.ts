// The scheduler on the client: only to label the 4 answer buttons. The backend
// computes and stores the real result (docs/SPEC.md, "Kiến trúc").
import { getSchedulingStates } from "scheduler";
import type { CardSched, Rating, SchedConfig } from "scheduler";
import type { CardDto, SettingsDto } from "shared";

export function toCardSched(card: CardDto): CardSched {
  return {
    id: card.id,
    queue_state: card.queue_state,
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    remaining_steps: card.remaining_steps,
    reps: card.reps,
    lapses: card.lapses,
    leeched: card.leeched,
    last_review_at: card.last_review_at === null ? null : new Date(card.last_review_at),
    new_position: card.new_position,
  };
}

export function toSchedConfig(s: SettingsDto): SchedConfig {
  return {
    desired_retention: s.desired_retention,
    learn_steps_min: s.learn_steps_min,
    relearn_steps_min: s.relearn_steps_min,
    max_interval: s.max_interval,
    leech_threshold: s.leech_threshold,
    fsrs_weights: s.fsrs_weights,
    rollover_hour: s.rollover_hour,
    timezone: s.timezone,
    new_per_day: s.new_per_day,
    reviews_per_day: s.reviews_per_day,
  };
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

function oneDecimal(x: number): string {
  const r = Math.round(x * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Short label for a time span, Anki-style: <1m, 10m, 3h, 4d, 2.5mo, 1.2y. */
export function formatSpan(seconds: number): string {
  if (seconds < MINUTE) return "<1m";
  if (seconds < HOUR) return `${Math.round(seconds / MINUTE)}m`;
  if (seconds < DAY) return `${oneDecimal(seconds / HOUR)}h`;
  if (seconds < MONTH) return `${Math.round(seconds / DAY)}d`;
  if (seconds < YEAR) return `${oneDecimal(seconds / MONTH)}mo`;
  return `${oneDecimal(seconds / YEAR)}y`;
}

/** What each answer would schedule: learning steps in time until due, reviews in days. */
export function answerLabels(card: CardDto, now: Date, cfg: SchedConfig): Record<Rating, string> {
  const states = getSchedulingStates(toCardSched(card), now, cfg);
  const label = (next: CardSched): string =>
    next.queue_state === "learning" || next.queue_state === "relearning"
      ? formatSpan(Math.max(0, (next.due.getTime() - now.getTime()) / 1000))
      : formatSpan(next.scheduled_days * DAY);
  return { 1: label(states[1]), 2: label(states[2]), 3: label(states[3]), 4: label(states[4]) };
}
