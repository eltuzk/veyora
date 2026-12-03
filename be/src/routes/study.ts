// GET /study/next (docs/SPEC.md, "Queue và phiên học").
import { and, asc, eq, inArray, like, lt, or, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { buildStudyQueue, dayIndex, dayStart } from "scheduler";
import type { StudyNextResponse } from "shared";
import { cards, decks, notes } from "../db/schema.js";
import { type AppEnv, type Deps, escapeLike, fail, isUuid } from "../http.js";
import { cardDto, noteDto, toCardSched, toSchedConfig } from "../mapping.js";
import { loadSettings } from "../settings.js";
import { doneToday } from "../today.js";

export function studyRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  /** ?deck=<id> (with its subdecks; omit for all decks) &limit=10 (max 50) */
  r.get("/next", async (c) => {
    const deckId = c.req.query("deck");
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 10) || 10, 1), 50);
    const now = deps.now();
    const cfg = toSchedConfig(await loadSettings(db));

    const where: SQL[] = [
      eq(cards.suspended, false),
      or(
        inArray(cards.queue_state, ["new", "learning", "relearning"]),
        and(eq(cards.queue_state, "review"), lt(cards.due, dayStart(dayIndex(now, cfg) + 1, cfg))),
      )!,
    ];
    if (deckId !== undefined) {
      if (!isUuid(deckId)) fail(400, "invalid_deck");
      const [deck] = await db.select().from(decks).where(eq(decks.id, deckId));
      if (!deck) fail(404, "deck_not_found");
      where.push(or(eq(decks.name, deck.name), like(decks.name, `${escapeLike(deck.name)}::%`))!);
    }
    const rows = await db
      .select({ card: cards, note: notes })
      .from(cards)
      .innerJoin(notes, eq(notes.id, cards.note_id))
      .innerJoin(decks, eq(decks.id, notes.deck_id))
      .where(and(...where))
      // Ties in new_position (cards of one note): template order, basic first.
      .orderBy(asc(cards.new_position), asc(cards.template), asc(cards.id));

    const pool = rows.map(({ card, note }) => ({
      ...toCardSched(card),
      note_id: card.note_id,
      suspended: card.suspended,
      buried_until: card.buried_until,
      row: card,
      noteRow: note,
    }));
    const queue = buildStudyQueue(pool, now, cfg, await doneToday(db, now, cfg));

    // At most one card per note in a batch: answering it buries its new/review
    // siblings, but the client would already hold them.
    const seen = new Set<string>();
    const batch: StudyNextResponse["cards"] = [];
    for (const c of queue.ordered) {
      if (batch.length >= limit) break;
      const learning = c.queue_state === "learning" || c.queue_state === "relearning";
      if (!learning && seen.has(c.note_id)) continue;
      seen.add(c.note_id);
      batch.push({ card: cardDto(c.row), note: noteDto(c.noteRow) });
    }

    const body: StudyNextResponse = {
      counts: { learning: queue.learning.length, review: queue.review.length, new: queue.new.length },
      cards: batch,
      next_learning_due: queue.nextLearningDue?.toISOString() ?? null,
    };
    return c.json(body);
  });

  return r;
}
