/** 1 = Again, 2 = Hard, 3 = Good, 4 = Easy (same numbering as Anki / FSRS). */
export type Rating = 1 | 2 | 3 | 4;
export const RATINGS: readonly Rating[] = [1, 2, 3, 4];

export type QueueState = "new" | "learning" | "review" | "relearning";

/** Scheduling fields of a card (mirrors the `cards` table in docs/SPEC.md). */
export interface CardSched {
  id: string;
  queue_state: QueueState;
  /** Learning: exact time. Review / day-learning: start (rollover) of the due day. New: unused. */
  due: Date;
  stability: number | null;
  difficulty: number | null;
  scheduled_days: number;
  remaining_steps: number;
  reps: number;
  lapses: number;
  leeched: boolean;
  last_review_at: Date | null;
  new_position: number;
}

export interface SchedConfig {
  desired_retention: number;
  learn_steps_min: readonly number[];
  relearn_steps_min: readonly number[];
  max_interval: number;
  leech_threshold: number;
  /** null = FSRS-6 default weights. */
  fsrs_weights: readonly number[] | null;
  rollover_hour: number;
  timezone: string;
  new_per_day: number;
  reviews_per_day: number;
}

/** Defaults from Anki rslib/src/deckconfig/mod.rs (see docs/SPEC.md). */
export const DEFAULT_SCHED_CONFIG: SchedConfig = Object.freeze({
  desired_retention: 0.9,
  learn_steps_min: [1, 10],
  relearn_steps_min: [10],
  max_interval: 36_500,
  leech_threshold: 8,
  fsrs_weights: null,
  rollover_hour: 4,
  timezone: "Asia/Ho_Chi_Minh",
  new_per_day: 20,
  reviews_per_day: 200,
});

export interface ReviewLogDraft {
  card_id: string;
  rating: Rating;
  reviewed_at: Date;
  /** Days passed to FSRS (rollover-based, as in Anki). */
  elapsed_days: number;
  state_before: CardSched;
  state_after: CardSched;
  scheduler_version: string;
}

export interface ReviewLog extends ReviewLogDraft {
  id: string;
  undone: boolean;
}
