import { z } from "zod";
import { CSV_MAX_CHARS } from "./csv.js";
import type { CsvRowProblem } from "./csv.js";

export * from "./csv.js";

// ---------- enums ----------

/** Card templates (docs/SPEC.md, "Kiểu thẻ và luồng ôn"), in generation order. */
export const TEMPLATES = ["basic", "synonym", "word_family", "typing", "dictation"] as const;
export const TemplateSchema = z.enum(TEMPLATES);
export type Template = z.infer<typeof TemplateSchema>;

export const QUEUE_STATES = ["new", "learning", "review", "relearning"] as const;
export type QueueStateDto = (typeof QUEUE_STATES)[number];

export const AUDIO_STATUSES = ["pending", "ok", "not_found", "error"] as const;
export type AudioStatus = (typeof AUDIO_STATUSES)[number];

export const RatingSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

// ---------- requests ----------

export const LoginRequestSchema = z.object({ password: z.string().min(1).max(1024) });
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

/** Full deck path, e.g. `ielts vocab::Cam10-Test2-P1::Academic`. */
const DeckNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((s) => s.split("::").every((part) => part.trim().length > 0), "empty deck name segment");

export const DeckCreateSchema = z.strictObject({ name: DeckNameSchema });
export const DeckUpdateSchema = DeckCreateSchema;
export type DeckCreate = z.infer<typeof DeckCreateSchema>;

const field = z.string().max(5000);
const NoteFields = {
  word: z.string().trim().min(1).max(200),
  ipa: field,
  meaning: field,
  example: field,
  example_translated: field,
  synonym: field,
  word_family: field,
  source: z.string().max(200),
  tags: z.array(z.string().trim().min(1).max(100)).max(50),
};

export const NoteCreateSchema = z.strictObject({
  deck_id: z.uuid(),
  word: NoteFields.word,
  ipa: NoteFields.ipa.default(""),
  meaning: NoteFields.meaning.default(""),
  example: NoteFields.example.default(""),
  example_translated: NoteFields.example_translated.default(""),
  synonym: NoteFields.synonym.default(""),
  word_family: NoteFields.word_family.default(""),
  source: NoteFields.source.default(""),
  tags: NoteFields.tags.default([]),
});
export type NoteCreate = z.infer<typeof NoteCreateSchema>;

export const NoteUpdateSchema = z.strictObject({ deck_id: z.uuid(), ...NoteFields }).partial();
export type NoteUpdate = z.infer<typeof NoteUpdateSchema>;

/** POST /notes/import. `dry_run` reports what would happen without writing. */
export const NoteImportSchema = z.strictObject({
  deck_id: z.uuid(),
  csv: z.string().min(1).max(CSV_MAX_CHARS),
  allow_duplicates: z.boolean().default(false),
  dry_run: z.boolean().default(false),
});
export type NoteImport = z.input<typeof NoteImportSchema>;

/** Card filters of GET /notes `card=`. */
export const CARD_FILTERS = ["new", "learning", "review", "suspended", "leech"] as const;
export type CardFilter = (typeof CARD_FILTERS)[number];

/** Body of POST /reviews (docs/SPEC.md, mục API). */
export const ReviewRequestSchema = z.object({
  id: z.uuid(),
  cardId: z.uuid(),
  rating: RatingSchema,
  reviewedAt: z.iso.datetime({ offset: true }),
  durationMs: z.number().int().nonnegative().max(86_400_000),
  typedAnswer: z.string().max(1000).optional(),
});
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const StepsSchema = z.array(z.number().positive().max(1_000_000)).max(20);

/** PATCH /settings. The password is not settable here (see be `set-password`). */
export const SettingsPatchSchema = z
  .strictObject({
    desired_retention: z.number().min(0.7).max(0.99),
    learn_steps_min: StepsSchema,
    relearn_steps_min: StepsSchema,
    new_per_day: z.number().int().min(0).max(9999),
    reviews_per_day: z.number().int().min(0).max(9999),
    max_interval: z.number().int().min(1).max(36_500),
    leech_threshold: z.number().int().min(1).max(99),
    fsrs_weights: z.array(z.number().finite()).length(21).nullable(),
    rollover_hour: z.number().int().min(0).max(23),
    timezone: z.string().refine(isTimeZone, "unknown time zone"),
    tts_voice: z.string().max(200).nullable(),
    enabled_templates: z
      .array(TemplateSchema)
      .min(1)
      .refine((a) => new Set(a).size === a.length, "duplicate template"),
    notify_times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM")).max(24),
  })
  .partial();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

// ---------- responses (dates are ISO strings) ----------

export interface DeckDto {
  id: string;
  name: string;
  created_at: string;
}

export interface CardDto {
  id: string;
  note_id: string;
  template: Template;
  queue_state: QueueStateDto;
  due: string;
  stability: number | null;
  difficulty: number | null;
  scheduled_days: number;
  remaining_steps: number;
  reps: number;
  lapses: number;
  leeched: boolean;
  suspended: boolean;
  buried_until: string | null;
  last_review_at: string | null;
  new_position: number;
}

export interface NoteDto {
  id: string;
  deck_id: string;
  word: string;
  ipa: string;
  meaning: string;
  example: string;
  example_translated: string;
  synonym: string;
  word_family: string;
  source: string;
  tags: string[];
  audio_status: AudioStatus;
  has_audio: boolean;
  created_at: string;
  updated_at: string;
}

export interface NoteWithCardsDto {
  note: NoteDto;
  cards: CardDto[];
}

export interface SettingsDto {
  desired_retention: number;
  learn_steps_min: number[];
  relearn_steps_min: number[];
  new_per_day: number;
  reviews_per_day: number;
  max_interval: number;
  leech_threshold: number;
  fsrs_weights: number[] | null;
  rollover_hour: number;
  timezone: string;
  tts_voice: string | null;
  enabled_templates: Template[];
  notify_times: string[];
  password_set: boolean;
}

export interface StudyNextResponse {
  /** Cards available in this session (before batching), per queue. */
  counts: { learning: number; review: number; new: number };
  /** Next cards to show, in order; at most one new/review card per note. */
  cards: { card: CardDto; note: NoteDto }[];
  /** Nothing due but learning cards pending: when the earliest one is due. */
  next_learning_due: string | null;
}

export interface StudyCounts {
  learning: number;
  review: number;
  new: number;
}

/** GET /study/counts: deck id → counts for that deck and its subdecks. */
export type StudyCountsResponse = Record<string, StudyCounts>;

export interface ReviewResponse {
  card: CardDto;
  log_id: string;
  /** Sibling cards buried until tomorrow. */
  buried: string[];
  /** true when this review id had already been recorded (resend). */
  duplicate: boolean;
}

export interface UndoResponse {
  card: CardDto;
  log_id: string;
}

export interface NoteImportResponse {
  dry_run: boolean;
  /** Notes created (or that would be, on a dry run). */
  imported: number;
  /** Cards created (or that would be). */
  cards: number;
  header: boolean;
  unknown_columns: string[];
  /** Rows not imported, in file order. */
  errors: CsvRowProblem[];
}

export interface ApiError {
  error: string;
  message?: string;
}
