import { and, eq, gte, sql } from "drizzle-orm";
import { dayIndex, dayStart } from "scheduler";
import type { DoneToday, SchedConfig } from "scheduler";
import type { Conn } from "./db/client.js";
import { reviewLogs } from "./db/schema.js";

/**
 * What was studied today (since the rollover), for the daily limits:
 * reviews = answers given to cards that were in Review, newCards = answers to New cards.
 */
export async function doneToday(db: Conn, now: Date, cfg: SchedConfig): Promise<DoneToday> {
  const start = dayStart(dayIndex(now, cfg), cfg);
  const [row] = await db
    .select({
      reviews: sql<number>`count(*) filter (where ${reviewLogs.state_before}->>'queue_state' = 'review')`,
      newCards: sql<number>`count(*) filter (where ${reviewLogs.state_before}->>'queue_state' = 'new')`,
    })
    .from(reviewLogs)
    .where(and(eq(reviewLogs.undone, false), gte(reviewLogs.reviewed_at, start)));
  return { reviews: Number(row?.reviews ?? 0), newCards: Number(row?.newCards ?? 0) };
}
