CREATE TYPE "public"."audio_status" AS ENUM('pending', 'ok', 'not_found', 'error');--> statement-breakpoint
CREATE TYPE "public"."card_template" AS ENUM('basic', 'synonym', 'word_family', 'typing', 'dictation');--> statement-breakpoint
CREATE TYPE "public"."queue_state" AS ENUM('new', 'learning', 'review', 'relearning');--> statement-breakpoint
CREATE TABLE "cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"template" "card_template" NOT NULL,
	"queue_state" "queue_state" DEFAULT 'new' NOT NULL,
	"due" timestamp with time zone NOT NULL,
	"stability" double precision,
	"difficulty" double precision,
	"scheduled_days" integer DEFAULT 0 NOT NULL,
	"remaining_steps" integer DEFAULT 0 NOT NULL,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"leeched" boolean DEFAULT false NOT NULL,
	"suspended" boolean DEFAULT false NOT NULL,
	"buried_until" date,
	"last_review_at" timestamp with time zone,
	"new_position" integer NOT NULL,
	CONSTRAINT "cards_note_template_unique" UNIQUE("note_id","template")
);
--> statement-breakpoint
CREATE TABLE "decks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decks_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"word" text NOT NULL,
	"ipa" text DEFAULT '' NOT NULL,
	"meaning" text DEFAULT '' NOT NULL,
	"example" text DEFAULT '' NOT NULL,
	"example_translated" text DEFAULT '' NOT NULL,
	"synonym" text DEFAULT '' NOT NULL,
	"word_family" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"audio_word_path" text,
	"audio_status" "audio_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_count" integer NOT NULL,
	CONSTRAINT "notification_log_slot_unique" UNIQUE("slot")
);
--> statement-breakpoint
CREATE TABLE "review_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"card_id" uuid NOT NULL,
	"rating" smallint NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	"elapsed_days" integer NOT NULL,
	"state_before" jsonb NOT NULL,
	"state_after" jsonb NOT NULL,
	"duration_ms" integer NOT NULL,
	"typed_answer" text,
	"scheduler_version" text NOT NULL,
	"undone" boolean DEFAULT false NOT NULL,
	CONSTRAINT "review_logs_rating_check" CHECK ("review_logs"."rating" between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"desired_retention" double precision DEFAULT 0.9 NOT NULL,
	"learn_steps_min" double precision[] DEFAULT '{1,10}'::double precision[] NOT NULL,
	"relearn_steps_min" double precision[] DEFAULT '{10}'::double precision[] NOT NULL,
	"new_per_day" integer DEFAULT 20 NOT NULL,
	"reviews_per_day" integer DEFAULT 200 NOT NULL,
	"max_interval" integer DEFAULT 36500 NOT NULL,
	"leech_threshold" integer DEFAULT 8 NOT NULL,
	"fsrs_weights" double precision[],
	"rollover_hour" integer DEFAULT 4 NOT NULL,
	"timezone" text DEFAULT 'Asia/Ho_Chi_Minh' NOT NULL,
	"tts_voice" text,
	"enabled_templates" text[] DEFAULT '{basic,synonym,word_family,typing,dictation}'::text[] NOT NULL,
	"notify_times" text[] DEFAULT '{20:00,22:00}'::text[] NOT NULL,
	"password_hash" text,
	CONSTRAINT "settings_single_row" CHECK ("settings"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cards_queue_due_idx" ON "cards" USING btree ("queue_state","due");--> statement-breakpoint
CREATE INDEX "notes_deck_id_idx" ON "notes" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "review_logs_card_id_idx" ON "review_logs" USING btree ("card_id");--> statement-breakpoint
CREATE INDEX "review_logs_reviewed_at_idx" ON "review_logs" USING btree ("reviewed_at");