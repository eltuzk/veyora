import { and, asc, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { NoteCreateSchema, NoteUpdateSchema } from "shared";
import type { NoteWithCardsDto } from "shared";
import { cardsOfNote, syncCards } from "../cardgen.js";
import type { Tx } from "../db/client.js";
import { cards, decks, notes, reviewLogs } from "../db/schema.js";
import type { NoteRow } from "../db/schema.js";
import { type AppEnv, type Deps, escapeLike, fail, isUuid, parseBody, uuidParam } from "../http.js";
import { cardDto, noteDto } from "../mapping.js";
import { loadSettings } from "../settings.js";

async function withCards(tx: Tx, note: NoteRow): Promise<NoteWithCardsDto> {
  return { note: noteDto(note), cards: (await cardsOfNote(tx, note.id)).map(cardDto) };
}

async function requireDeck(tx: Tx, deckId: string) {
  const [deck] = await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId));
  if (!deck) fail(422, "deck_not_found");
}

export function noteRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  /** ?deck=<id>&q=<text in word/meaning>&limit=50&offset=0 */
  r.get("/", async (c) => {
    const deck = c.req.query("deck");
    const q = c.req.query("q")?.trim();
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
    const where: SQL[] = [];
    if (deck !== undefined) {
      if (!isUuid(deck)) fail(400, "invalid_deck");
      where.push(eq(notes.deck_id, deck));
    }
    if (q) {
      const pattern = `%${escapeLike(q)}%`;
      where.push(or(ilike(notes.word, pattern), ilike(notes.meaning, pattern))!);
    }
    const rows = await db
      .select()
      .from(notes)
      .where(and(...where))
      .orderBy(desc(notes.created_at), asc(notes.id))
      .limit(limit)
      .offset(offset);
    const cardRows =
      rows.length === 0 ? [] : await db.select().from(cards).where(inArray(cards.note_id, rows.map((n) => n.id)));
    return c.json(
      rows.map((n) => ({
        note: noteDto(n),
        cards: cardRows.filter((card) => card.note_id === n.id).map(cardDto),
      })),
    );
  });

  r.get("/:id", async (c) => {
    const id = uuidParam(c, "id");
    return db.transaction(async (tx) => {
      const [note] = await tx.select().from(notes).where(eq(notes.id, id));
      if (!note) fail(404, "not_found");
      return c.json(await withCards(tx, note));
    });
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, NoteCreateSchema);
    const now = deps.now();
    return db.transaction(async (tx) => {
      await requireDeck(tx, body.deck_id);
      const settings = await loadSettings(tx);
      const [note] = await tx
        .insert(notes)
        .values({ ...body, audio_status: "pending", created_at: now, updated_at: now })
        .returning();
      await syncCards(tx, note!, settings.enabled_templates, now);
      return c.json(await withCards(tx, note!), 201);
    });
  });

  r.patch("/:id", async (c) => {
    const id = uuidParam(c, "id");
    const body = await parseBody(c, NoteUpdateSchema);
    const now = deps.now();
    return db.transaction(async (tx) => {
      const [old] = await tx.select().from(notes).where(eq(notes.id, id)).for("update");
      if (!old) fail(404, "not_found");
      if (body.deck_id !== undefined) await requireDeck(tx, body.deck_id);
      // A new word needs its audio fetched again (SPEC, "Audio", step 1).
      const audio =
        body.word !== undefined && body.word !== old.word ? { audio_status: "pending" as const, audio_word_path: null } : {};
      const [note] = await tx
        .update(notes)
        .set({ ...body, ...audio, updated_at: now })
        .where(eq(notes.id, id))
        .returning();
      const settings = await loadSettings(tx);
      await syncCards(tx, note!, settings.enabled_templates, now);
      return c.json(await withCards(tx, note!));
    });
  });

  /** Refused once any of its cards has a review: review_logs is append-only. Suspend instead. */
  r.delete("/:id", async (c) => {
    const id = uuidParam(c, "id");
    return db.transaction(async (tx) => {
      const [note] = await tx.select({ id: notes.id }).from(notes).where(eq(notes.id, id)).for("update");
      if (!note) fail(404, "not_found");
      const [reviewed] = await tx
        .select({ id: reviewLogs.id })
        .from(reviewLogs)
        .innerJoin(cards, eq(cards.id, reviewLogs.card_id))
        .where(eq(cards.note_id, id))
        .limit(1);
      if (reviewed) fail(409, "note_has_reviews", "a reviewed note cannot be deleted; suspend its cards instead");
      await tx.delete(notes).where(eq(notes.id, id));
      return c.body(null, 204);
    });
  });

  return r;
}
