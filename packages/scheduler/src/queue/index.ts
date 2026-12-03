// Study queue (docs/SPEC.md, "Queue và phiên học"). Not part of Anki's states/;
// a simpler version of Anki's queue builder.
import { dateToDayIndex, dayIndex, dayIndexToDate } from "../day.js";
import type { CardSched, SchedConfig } from "../types.js";

export interface QueueCard extends CardSched {
  note_id: string;
  suspended: boolean;
  /** SQL date (YYYY-MM-DD) or null. */
  buried_until: string | null;
}

export interface StudyQueue<C extends QueueCard> {
  /** Learning / relearning cards due now, earliest first. */
  learning: C[];
  /** Review cards due today or earlier, earliest first, within the daily limit. */
  review: C[];
  /** New cards by `new_position`, within the daily limit. */
  new: C[];
  /** Session order: learning, then review, then new. */
  ordered: C[];
  /** Nothing due but learning cards pending → show a countdown to the earliest one. */
  nextLearningDue: Date | null;
}

export interface DoneToday {
  reviews: number;
  newCards: number;
}

function available(card: QueueCard, today: number): boolean {
  if (card.suspended) return false;
  if (card.buried_until !== null && dateToDayIndex(card.buried_until) > today) return false;
  return true;
}

export function buildStudyQueue<C extends QueueCard>(
  cards: readonly C[],
  now: Date,
  cfg: SchedConfig,
  done: DoneToday,
): StudyQueue<C> {
  const today = dayIndex(now, cfg);
  const pool = cards.filter((c) => available(c, today));
  const byDue = (a: C, b: C) => a.due.getTime() - b.due.getTime();

  const inLearning = pool.filter((c) => c.queue_state === "learning" || c.queue_state === "relearning");
  const learning = inLearning.filter((c) => c.due.getTime() <= now.getTime()).sort(byDue);

  const review = pool
    .filter((c) => c.queue_state === "review" && dayIndex(c.due, cfg) <= today)
    .sort(byDue)
    .slice(0, Math.max(cfg.reviews_per_day - done.reviews, 0));

  const newCards = pool
    .filter((c) => c.queue_state === "new")
    .sort((a, b) => a.new_position - b.new_position)
    .slice(0, Math.max(cfg.new_per_day - done.newCards, 0));

  const ordered = [...learning, ...review, ...newCards];
  let nextLearningDue: Date | null = null;
  if (ordered.length === 0) {
    // Includes steps that crossed the rollover (due at the start of tomorrow).
    const later = inLearning.filter((c) => c.due.getTime() > now.getTime());
    for (const c of later) {
      if (nextLearningDue === null || c.due < nextLearningDue) nextLearningDue = c.due;
    }
  }
  return { learning, review, new: newCards, ordered, nextLearningDue };
}

/**
 * Bury siblings: after answering a card, its new/review siblings (same note)
 * are hidden until tomorrow. Returns the ids to update and the date to set.
 */
export function siblingsToBury(
  answered: Pick<QueueCard, "id" | "note_id">,
  cards: readonly QueueCard[],
  now: Date,
  cfg: SchedConfig,
): { ids: string[]; buried_until: string } {
  const ids = cards
    .filter(
      (c) =>
        c.note_id === answered.note_id &&
        c.id !== answered.id &&
        (c.queue_state === "new" || c.queue_state === "review"),
    )
    .map((c) => c.id);
  return { ids, buried_until: dayIndexToDate(dayIndex(now, cfg) + 1) };
}
