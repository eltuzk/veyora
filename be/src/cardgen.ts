// Card generation (docs/SPEC.md, "Data model" + "Kiểu thẻ và luồng ôn").
import { and, eq, sql } from "drizzle-orm";
import { TEMPLATES } from "shared";
import type { Template } from "shared";
import type { Tx } from "./db/client.js";
import { cards } from "./db/schema.js";
import type { CardRow, NoteRow } from "./db/schema.js";

type NoteFields = Pick<NoteRow, "synonym" | "word_family" | "audio_status">;

/** Whether a note has what a template needs. */
export function qualifies(template: Template, note: NoteFields): boolean {
  switch (template) {
    case "basic":
    case "typing":
      return true;
    case "synonym":
      return note.synonym.trim() !== "";
    case "word_family":
      return note.word_family.trim() !== "";
    case "dictation":
      return note.audio_status === "ok";
  }
}

export function wantedTemplates(note: NoteFields, enabled: readonly string[]): Template[] {
  return TEMPLATES.filter((t) => enabled.includes(t) && qualifies(t, note));
}

/**
 * Add the cards a note now qualifies for. Existing cards are never removed:
 * like Anki, a card whose field was emptied (or whose template was disabled)
 * stays, with its history; suspend it to stop seeing it.
 * New cards of one call share one new position (the next free one), as Anki
 * gives all new cards of a note the note's position.
 */
export async function syncCards(tx: Tx, note: NoteRow, enabled: readonly string[], now: Date): Promise<CardRow[]> {
  const existing = await tx.select({ template: cards.template }).from(cards).where(eq(cards.note_id, note.id));
  const have = new Set(existing.map((c) => c.template));
  const missing = wantedTemplates(note, enabled).filter((t) => !have.has(t));
  if (missing.length === 0) return [];
  const next = await nextNewPosition(tx);
  return tx
    .insert(cards)
    .values(missing.map((template) => ({ note_id: note.id, template, due: now, new_position: next })))
    .returning();
}

/**
 * The next free new position. Takes a transaction-scoped advisory lock, so
 * one writer at a time hands out positions until its transaction ends.
 */
export async function nextNewPosition(tx: Tx): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(7364552)`);
  const [{ next }] = (await tx
    .select({ next: sql<number>`coalesce(max(${cards.new_position}), -1) + 1` })
    .from(cards)) as [{ next: number }];
  return Number(next);
}

export async function cardsOfNote(tx: Tx, noteId: string): Promise<CardRow[]> {
  const rows = await tx.select().from(cards).where(and(eq(cards.note_id, noteId)));
  const order = (t: string) => TEMPLATES.indexOf(t as Template);
  return rows.sort((a, b) => order(a.template) - order(b.template));
}
