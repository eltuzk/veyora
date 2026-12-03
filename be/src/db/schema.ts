// Tables from docs/SPEC.md, "Data model". JS keys keep the column names
// (snake_case) so a card row maps straight onto the scheduler's CardSched.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { TEMPLATES } from "shared";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const audioStatus = pgEnum("audio_status", ["pending", "ok", "not_found", "error"]);
export const cardTemplate = pgEnum("card_template", TEMPLATES);
export const queueState = pgEnum("queue_state", ["new", "learning", "review", "relearning"]);

export const decks = pgTable("decks", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  created_at: tstz("created_at").notNull().defaultNow(),
});

export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deck_id: uuid("deck_id")
      .notNull()
      .references(() => decks.id),
    word: text("word").notNull(),
    ipa: text("ipa").notNull().default(""),
    meaning: text("meaning").notNull().default(""),
    example: text("example").notNull().default(""),
    example_translated: text("example_translated").notNull().default(""),
    synonym: text("synonym").notNull().default(""),
    word_family: text("word_family").notNull().default(""),
    source: text("source").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    audio_word_path: text("audio_word_path"),
    audio_status: audioStatus("audio_status").notNull().default("pending"),
    created_at: tstz("created_at").notNull().defaultNow(),
    updated_at: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("notes_deck_id_idx").on(t.deck_id)],
);

export const cards = pgTable(
  "cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    note_id: uuid("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    template: cardTemplate("template").notNull(),
    queue_state: queueState("queue_state").notNull().default("new"),
    due: tstz("due").notNull(),
    // SPEC says `real`; double precision keeps the stored state identical to the
    // scheduler's output and to review_logs.state_after, so replay() matches the row.
    stability: doublePrecision("stability"),
    difficulty: doublePrecision("difficulty"),
    scheduled_days: integer("scheduled_days").notNull().default(0),
    remaining_steps: integer("remaining_steps").notNull().default(0),
    reps: integer("reps").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    leeched: boolean("leeched").notNull().default(false),
    suspended: boolean("suspended").notNull().default(false),
    buried_until: date("buried_until", { mode: "string" }),
    last_review_at: tstz("last_review_at"),
    new_position: integer("new_position").notNull(),
  },
  (t) => [
    unique("cards_note_template_unique").on(t.note_id, t.template),
    index("cards_queue_due_idx").on(t.queue_state, t.due),
  ],
);

/** Append-only (CLAUDE.md rule 7): only `undone` is ever updated. */
export const reviewLogs = pgTable(
  "review_logs",
  {
    id: uuid("id").primaryKey(),
    // No ON DELETE: a card with reviews cannot be deleted (the API refuses first).
    card_id: uuid("card_id")
      .notNull()
      .references(() => cards.id),
    rating: smallint("rating").notNull(),
    reviewed_at: tstz("reviewed_at").notNull(),
    elapsed_days: integer("elapsed_days").notNull(),
    state_before: jsonb("state_before").notNull(),
    state_after: jsonb("state_after").notNull(),
    duration_ms: integer("duration_ms").notNull(),
    typed_answer: text("typed_answer"),
    scheduler_version: text("scheduler_version").notNull(),
    undone: boolean("undone").notNull().default(false),
  },
  (t) => [
    check("review_logs_rating_check", sql`${t.rating} between 1 and 4`),
    index("review_logs_card_id_idx").on(t.card_id),
    index("review_logs_reviewed_at_idx").on(t.reviewed_at),
  ],
);

/** One row, id = 1. */
export const settings = pgTable(
  "settings",
  {
    id: smallint("id").primaryKey().default(1),
    desired_retention: doublePrecision("desired_retention").notNull().default(0.9),
    learn_steps_min: doublePrecision("learn_steps_min").array().notNull().default(sql`'{1,10}'::double precision[]`),
    relearn_steps_min: doublePrecision("relearn_steps_min").array().notNull().default(sql`'{10}'::double precision[]`),
    new_per_day: integer("new_per_day").notNull().default(20),
    reviews_per_day: integer("reviews_per_day").notNull().default(200),
    max_interval: integer("max_interval").notNull().default(36_500),
    leech_threshold: integer("leech_threshold").notNull().default(8),
    /** null = FSRS-6 default weights. */
    fsrs_weights: doublePrecision("fsrs_weights").array(),
    rollover_hour: integer("rollover_hour").notNull().default(4),
    timezone: text("timezone").notNull().default("Asia/Ho_Chi_Minh"),
    tts_voice: text("tts_voice"),
    enabled_templates: text("enabled_templates")
      .array()
      .notNull()
      .default(sql`'{basic,synonym,word_family,typing,dictation}'::text[]`),
    notify_times: text("notify_times").array().notNull().default(sql`'{20:00,22:00}'::text[]`),
    password_hash: text("password_hash"),
  },
  (t) => [check("settings_single_row", sql`${t.id} = 1`)],
);

export const notificationLog = pgTable("notification_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  slot: text("slot").notNull().unique(),
  sent_at: tstz("sent_at").notNull().defaultNow(),
  due_count: integer("due_count").notNull(),
});

export type CardRow = typeof cards.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
export type DeckRow = typeof decks.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type ReviewLogRow = typeof reviewLogs.$inferSelect;
