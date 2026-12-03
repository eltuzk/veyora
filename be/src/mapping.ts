// Row <-> scheduler <-> JSON conversions.
import type { CardSched } from "scheduler";
import type { CardDto, DeckDto, NoteDto, SettingsDto, Template } from "shared";
import type { SchedConfig } from "scheduler";
import type { CardRow, DeckRow, NoteRow, SettingsRow } from "./db/schema.js";

/** The scheduling fields of a card row. */
export function toCardSched(row: CardRow): CardSched {
  return {
    id: row.id,
    queue_state: row.queue_state,
    due: row.due,
    stability: row.stability,
    difficulty: row.difficulty,
    scheduled_days: row.scheduled_days,
    remaining_steps: row.remaining_steps,
    reps: row.reps,
    lapses: row.lapses,
    leeched: row.leeched,
    last_review_at: row.last_review_at,
    new_position: row.new_position,
  };
}

/** Columns to write back after the scheduler changed a card (id excluded). */
export function schedColumns(card: CardSched) {
  return {
    queue_state: card.queue_state,
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    remaining_steps: card.remaining_steps,
    reps: card.reps,
    lapses: card.lapses,
    leeched: card.leeched,
    last_review_at: card.last_review_at,
    new_position: card.new_position,
  };
}

/** CardSched as stored in review_logs.state_before / state_after (dates as ISO strings). */
export type CardSchedJson = Omit<CardSched, "due" | "last_review_at"> & { due: string; last_review_at: string | null };

export function cardSchedToJson(card: CardSched): CardSchedJson {
  return { ...card, due: card.due.toISOString(), last_review_at: card.last_review_at?.toISOString() ?? null };
}

export function cardSchedFromJson(json: CardSchedJson): CardSched {
  return {
    ...json,
    due: new Date(json.due),
    last_review_at: json.last_review_at === null ? null : new Date(json.last_review_at),
  };
}

export function cardDto(row: CardRow): CardDto {
  return {
    ...row,
    template: row.template,
    due: row.due.toISOString(),
    last_review_at: row.last_review_at?.toISOString() ?? null,
  };
}

export function noteDto(row: NoteRow): NoteDto {
  const { audio_word_path, ...rest } = row;
  return {
    ...rest,
    has_audio: audio_word_path !== null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export function deckDto(row: DeckRow): DeckDto {
  return { ...row, created_at: row.created_at.toISOString() };
}

export function settingsDto(row: SettingsRow): SettingsDto {
  const { id: _id, password_hash, ...rest } = row;
  return { ...rest, enabled_templates: rest.enabled_templates as Template[], password_set: password_hash !== null };
}

export function toSchedConfig(row: SettingsRow): SchedConfig {
  return {
    desired_retention: row.desired_retention,
    learn_steps_min: row.learn_steps_min,
    relearn_steps_min: row.relearn_steps_min,
    max_interval: row.max_interval,
    leech_threshold: row.leech_threshold,
    fsrs_weights: row.fsrs_weights,
    rollover_hour: row.rollover_hour,
    timezone: row.timezone,
    new_per_day: row.new_per_day,
    reviews_per_day: row.reviews_per_day,
  };
}
