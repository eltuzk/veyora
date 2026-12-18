import { randomUUID } from "node:crypto";
import { and, arrayContains, asc, count, desc, eq, ilike, inArray, like, or, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import {
  CARD_FILTERS,
  CSV_MAX_ROWS,
  TEMPLATES,
  NoteCreateSchema,
  NoteImportSchema,
  NoteUpdateSchema,
  csvToNotes,
  wordKey,
} from "shared";
import type { CardFilter, CsvNotes, CsvRowProblem, NoteImportResponse, NoteWithCardsDto } from "shared";
import { cardsOfNote, nextNewPosition, syncCards, wantedTemplates } from "../cardgen.js";
import type { Conn, Tx } from "../db/client.js";
import { cards, decks, notes, reviewLogs } from "../db/schema.js";
import type { NoteRow } from "../db/schema.js";
import { type AppEnv, type Deps, escapeLike, fail, isUuid, parseBody, uuidParam } from "../http.js";
import { cardDto, noteDto } from "../mapping.js";
import { loadSettings } from "../settings.js";

async function withCards(tx: Tx, note: NoteRow): Promise<NoteWithCardsDto> {
  return { note: noteDto(note), cards: (await cardsOfNote(tx, note.id)).map(cardDto) };
}

function cardWhere(filter: CardFilter): SQL {
  switch (filter) {
    case "new":
      return and(eq(cards.queue_state, "new"), eq(cards.suspended, false))!;
    case "learning":
      return and(inArray(cards.queue_state, ["learning", "relearning"]), eq(cards.suspended, false))!;
    case "review":
      return and(eq(cards.queue_state, "review"), eq(cards.suspended, false))!;
    case "suspended":
      return eq(cards.suspended, true);
    case "leech":
      return eq(cards.leeched, true);
  }
}

const TEMPLATE_ORDER = new Map<string, number>(TEMPLATES.map((t, i) => [t, i]));
const templateRank = (template: string) => TEMPLATE_ORDER.get(template) ?? TEMPLATES.length;
function sortCards<T extends { template: string }>(rows: T[]): T[] {
  return rows.sort((a, b) => templateRank(a.template) - templateRank(b.template));
}

interface BrowseQuery {
  deck: string | undefined;
  q: string | undefined;
  tag: string | undefined;
  card: string | undefined;
}

/** WHERE clauses of GET /notes. Fails 400 on an unknown deck or card filter. */
async function browseWhere(conn: Conn, query: BrowseQuery): Promise<SQL[]> {
  const where: SQL[] = [];
  if (query.deck !== undefined) {
    if (!isUuid(query.deck)) fail(400, "invalid_deck");
    const [row] = await conn.select({ name: decks.name }).from(decks).where(eq(decks.id, query.deck));
    if (!row) fail(400, "invalid_deck");
    const tree = conn
      .select({ id: decks.id })
      .from(decks)
      .where(or(eq(decks.name, row.name), like(decks.name, `${escapeLike(row.name)}::%`)));
    where.push(inArray(notes.deck_id, tree));
  }
  if (query.q) {
    const pattern = `%${escapeLike(query.q)}%`;
    where.push(or(...[notes.word, notes.meaning, notes.synonym, notes.source].map((col) => ilike(col, pattern)))!);
  }
  if (query.tag) where.push(arrayContains(notes.tags, [query.tag]));
  if (query.card !== undefined) {
    if (!(CARD_FILTERS as readonly string[]).includes(query.card)) fail(400, "invalid_card_filter");
    const matching = conn.select({ id: cards.note_id }).from(cards).where(cardWhere(query.card as CardFilter));
    where.push(inArray(notes.id, matching));
  }
  return where;
}

/** Split `rows` into those whose word is not yet in the deck and `duplicate` errors for the rest. */
async function dropExistingWords(
  tx: Tx,
  deckId: string,
  rows: CsvNotes["rows"],
): Promise<{ rows: CsvNotes["rows"]; errors: CsvRowProblem[] }> {
  const existing = await tx.select({ word: notes.word }).from(notes).where(eq(notes.deck_id, deckId));
  const have = new Set(existing.map((n) => wordKey(n.word)));
  const kept: CsvNotes["rows"] = [];
  const errors: CsvRowProblem[] = [];
  for (const row of rows) {
    if (have.has(wordKey(row.fields.word))) errors.push({ line: row.line, word: row.fields.word, error: "duplicate" });
    else kept.push(row);
  }
  return { rows: kept, errors };
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function requireDeck(tx: Tx, deckId: string) {
  const [deck] = await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId));
  if (!deck) fail(422, "deck_not_found");
}

export function noteRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  /**
   * Browse. `?deck=<id>` (with its subdecks) `&q=<text in word, meaning, synonym, source>`
   * `&tag=<tag>&card=new|learning|review|suspended|leech&limit=50&offset=0`.
   * Newest first; the total matching count is in the `X-Total-Count` header.
   */
  r.get("/", async (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
    const where = await browseWhere(db, {
      deck: c.req.query("deck"),
      q: c.req.query("q")?.trim(),
      tag: c.req.query("tag")?.trim(),
      card: c.req.query("card"),
    });
    const [{ total }] = (await db.select({ total: count() }).from(notes).where(and(...where))) as [{ total: number }];
    const rows = await db
      .select()
      .from(notes)
      .where(and(...where))
      .orderBy(desc(notes.created_at), asc(notes.id))
      .limit(limit)
      .offset(offset);
    const cardRows =
      rows.length === 0 ? [] : await db.select().from(cards).where(inArray(cards.note_id, rows.map((n) => n.id)));
    c.header("X-Total-Count", String(total));
    return c.json(
      rows.map((n) => ({
        note: noteDto(n),
        cards: sortCards(cardRows.filter((card) => card.note_id === n.id)).map(cardDto),
      })),
    );
  });

  /**
   * Import `;`-separated CSV into one deck (docs/SPEC.md, mục API). Valid rows
   * are imported together; the others come back as errors with their line.
   * A word already in the deck is a duplicate unless `allow_duplicates`.
   */
  r.post("/import", async (c) => {
    const body = await parseBody(c, NoteImportSchema);
    const parsed = csvToNotes(body.csv);
    if (parsed.rows.length + parsed.errors.length > CSV_MAX_ROWS) {
      fail(422, "too_many_rows", `at most ${CSV_MAX_ROWS} rows per import`);
    }
    const now = deps.now();
    return db.transaction(async (tx) => {
      await requireDeck(tx, body.deck_id);
      const { rows, errors: duplicates } = body.allow_duplicates
        ? { rows: parsed.rows, errors: [] }
        : await dropExistingWords(tx, body.deck_id, parsed.rows);
      const errors = [...parsed.errors, ...duplicates].sort((a, b) => a.line - b.line);

      const settings = await loadSettings(tx);
      // A fresh note has audio_status "pending", so no dictation card yet.
      const templates = rows.map((row) => wantedTemplates({ ...row.fields, audio_status: "pending" }, settings.enabled_templates));
      const response: NoteImportResponse = {
        dry_run: body.dry_run,
        imported: rows.length,
        cards: templates.reduce((n, t) => n + t.length, 0),
        header: parsed.header,
        unknown_columns: parsed.unknown_columns,
        errors,
      };
      if (body.dry_run || rows.length === 0) return c.json(response);

      // Ids made here so each note's cards can be built without relying on RETURNING order.
      // created_at steps 1 ms per row so Browse (newest first) keeps the file order.
      const noteValues = rows.map((row, i) => {
        const at = new Date(now.getTime() + i);
        return { ...row.fields, id: randomUUID(), deck_id: body.deck_id, audio_status: "pending" as const, created_at: at, updated_at: at };
      });
      for (const chunk of chunks(noteValues, 500)) await tx.insert(notes).values(chunk);
      // Like Anki, each note gets its own new position, in file order.
      const first = await nextNewPosition(tx);
      const cardValues = noteValues.flatMap((note, i) =>
        templates[i]!.map((template) => ({ note_id: note.id, template, due: now, new_position: first + i })),
      );
      for (const chunk of chunks(cardValues, 1000)) await tx.insert(cards).values(chunk);
      return c.json(response, 201);
    });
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
