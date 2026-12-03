// POST /reviews and POST /reviews/undo (docs/SPEC.md, "API" + "Queue và phiên học").
import { and, desc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { Hono } from "hono";
import { answerCard, dayIndex, dayIndexToDate, dayStart, siblingsToBury } from "scheduler";
import { ReviewRequestSchema } from "shared";
import type { ReviewResponse, UndoResponse } from "shared";
import type { Conn, Tx } from "../db/client.js";
import { cards, reviewLogs } from "../db/schema.js";
import type { CardRow } from "../db/schema.js";
import { type AppEnv, type Deps, fail, parseBody } from "../http.js";
import {
  cardDto,
  cardSchedFromJson,
  cardSchedToJson,
  schedColumns,
  toCardSched,
  toSchedConfig,
} from "../mapping.js";
import type { CardSchedJson } from "../mapping.js";
import { loadSettings } from "../settings.js";

/** Client and server clocks may differ by at most this much. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

/** Thrown inside the transaction when another request stored the same review id first. */
class DuplicateReview extends Error {}

async function duplicateResponse(tx: Conn, logId: string, cardId: string): Promise<ReviewResponse | null> {
  const [log] = await tx.select().from(reviewLogs).where(eq(reviewLogs.id, logId));
  if (!log) return null;
  if (log.card_id !== cardId) fail(409, "review_id_conflict", "this review id was used for another card");
  const [card] = await tx.select().from(cards).where(eq(cards.id, cardId));
  return { card: cardDto(card!), log_id: log.id, buried: [], duplicate: true };
}

export function reviewRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  r.post("/", async (c) => {
    const body = await parseBody(c, ReviewRequestSchema);

    // Resend of a stored review: answer as before, whatever the clock says now.
    const dup = await duplicateResponse(db, body.id, body.cardId);
    if (dup) return c.json(dup);

    // The server's clock schedules; the client's is only checked against it.
    const now = deps.now();
    if (Math.abs(new Date(body.reviewedAt).getTime() - now.getTime()) > MAX_CLOCK_SKEW_MS) {
      fail(422, "clock_skew", "reviewedAt differs from the server clock by more than 5 minutes");
    }

    try {
      const res = await db.transaction(async (tx): Promise<ReviewResponse> => {
        const [row] = await tx.select().from(cards).where(eq(cards.id, body.cardId)).for("update");
        if (!row) fail(404, "card_not_found");
        if (row.suspended) fail(409, "card_suspended");
        const cfg = toSchedConfig(await loadSettings(tx));

        const { card: next, log } = answerCard(toCardSched(row), body.rating, now, cfg);
        const inserted = await tx
          .insert(reviewLogs)
          .values({
            id: body.id,
            card_id: row.id,
            rating: log.rating,
            // = the `now` the card was scheduled with, so replay() rebuilds the same card.
            reviewed_at: log.reviewed_at,
            elapsed_days: log.elapsed_days,
            state_before: cardSchedToJson(log.state_before),
            state_after: cardSchedToJson(log.state_after),
            duration_ms: body.durationMs,
            typed_answer: body.typedAnswer ?? null,
            scheduler_version: log.scheduler_version,
          })
          .onConflictDoNothing({ target: reviewLogs.id })
          .returning({ id: reviewLogs.id });
        if (inserted.length === 0) throw new DuplicateReview();

        const [updated] = await tx.update(cards).set(schedColumns(next)).where(eq(cards.id, row.id)).returning();

        // Bury new/review siblings until tomorrow.
        const siblings = await tx.select().from(cards).where(and(eq(cards.note_id, row.note_id), ne(cards.id, row.id)));
        const bury = siblingsToBury(row, siblings.map((s) => ({ ...toCardSched(s), ...s })), now, cfg);
        if (bury.ids.length > 0) {
          await tx.update(cards).set({ buried_until: bury.buried_until }).where(inArray(cards.id, bury.ids));
        }
        return { card: cardDto(updated!), log_id: body.id, buried: bury.ids, duplicate: false };
      });
      return c.json(res);
    } catch (err) {
      if (!(err instanceof DuplicateReview)) throw err;
      const again = await duplicateResponse(db, body.id, body.cardId);
      return c.json(again!);
    }
  });

  /** Undo the latest answer: mark its log undone and put the card back as it was. */
  r.post("/undo", async (c) => {
    const res = await db.transaction(async (tx): Promise<UndoResponse> => {
      const [log] = await tx
        .select()
        .from(reviewLogs)
        .where(eq(reviewLogs.undone, false))
        .orderBy(desc(reviewLogs.reviewed_at), desc(reviewLogs.id))
        .limit(1)
        .for("update");
      if (!log) fail(404, "nothing_to_undo");
      const [card] = await tx.select().from(cards).where(eq(cards.id, log.card_id)).for("update");
      const before = cardSchedFromJson(log.state_before as CardSchedJson);

      await tx.update(reviewLogs).set({ undone: true }).where(eq(reviewLogs.id, log.id));
      const [restored] = await tx.update(cards).set(schedColumns(before)).where(eq(cards.id, card!.id)).returning();
      await unburySiblings(tx, card!, log.id, log.reviewed_at, toSchedConfig(await loadSettings(tx)));
      return { card: cardDto(restored!), log_id: log.id };
    });
    return c.json(res);
  });

  return r;
}

/**
 * Undo the burial the answer caused, unless another answer on the same note
 * that day (still counted, on this card or a sibling) buries the siblings anyway.
 */
async function unburySiblings(
  tx: Tx,
  card: CardRow,
  undoneLogId: string,
  reviewedAt: Date,
  cfg: ReturnType<typeof toSchedConfig>,
) {
  const day = dayIndex(reviewedAt, cfg);
  const noteCards = await tx.select({ id: cards.id }).from(cards).where(eq(cards.note_id, card.note_id));
  const siblingIds = noteCards.map((c) => c.id).filter((id) => id !== card.id);
  if (siblingIds.length === 0) return;
  const [other] = await tx
    .select({ id: reviewLogs.id })
    .from(reviewLogs)
    .where(
      and(
        eq(reviewLogs.undone, false),
        ne(reviewLogs.id, undoneLogId),
        inArray(
          reviewLogs.card_id,
          noteCards.map((c) => c.id),
        ),
        gte(reviewLogs.reviewed_at, dayStart(day, cfg)),
        lt(reviewLogs.reviewed_at, dayStart(day + 1, cfg)),
      ),
    )
    .limit(1);
  if (other) return;
  await tx
    .update(cards)
    .set({ buried_until: null })
    .where(and(inArray(cards.id, siblingIds), eq(cards.buried_until, dayIndexToDate(day + 1))));
}
