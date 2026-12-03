import { asc, eq } from "drizzle-orm";
import { answerCard, DEFAULT_SCHED_CONFIG, replay } from "scheduler";
import type { ReviewLog } from "scheduler";
import type {
  CardDto,
  DeckDto,
  NoteWithCardsDto,
  ReviewResponse,
  StudyCountsResponse,
  StudyNextResponse,
  UndoResponse,
} from "shared";
import { beforeEach, describe, expect, it } from "vitest";
import { cards, reviewLogs } from "../src/db/schema.js";
import { cardSchedFromJson, toCardSched } from "../src/mapping.js";
import type { CardSchedJson } from "../src/mapping.js";
import { harness, type Harness } from "./harness.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let h: Harness;
let deck: DeckDto;
beforeEach(async () => {
  h = await harness();
  await h.login();
  deck = (await h.json<DeckDto>("POST", "/decks", { name: "ielts" })).body;
});

async function note(word: string, extra: Record<string, string> = {}, deckId = deck.id) {
  return (await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deckId, word, ...extra })).body;
}

function review(cardId: string, rating: 1 | 2 | 3 | 4, id: string = crypto.randomUUID(), reviewedAt = h.clock.now) {
  return h.json<ReviewResponse>("POST", "/reviews", {
    id,
    cardId,
    rating,
    reviewedAt: reviewedAt.toISOString(),
    durationMs: 4200,
  });
}

const next = (q = "") => h.json<StudyNextResponse>("GET", `/study/next${q}`).then((r) => r.body);
const ids = (r: StudyNextResponse) => r.cards.map((c) => c.card.id);

async function cardRow(id: string) {
  const [row] = await h.db.select().from(cards).where(eq(cards.id, id));
  return row!;
}

describe("POST /reviews", () => {
  it("stores exactly what the scheduler computes, with the server clock", async () => {
    const n = await note("abate");
    const card = n.cards[0]!;
    const before = toCardSched(await cardRow(card.id));
    // Client clock 2 minutes behind: accepted, but the server's time schedules.
    const res = await review(card.id, 3, undefined, new Date(h.clock.now.getTime() - 2 * 60_000));
    expect(res.status).toBe(200);
    expect(res.body.duplicate).toBe(false);

    const expected = answerCard(before, 3, h.clock.now, DEFAULT_SCHED_CONFIG).card;
    expect(toCardSched(await cardRow(card.id))).toEqual(expected);

    const [log] = await h.db.select().from(reviewLogs);
    expect(log).toMatchObject({ card_id: card.id, rating: 3, duration_ms: 4200, undone: false, elapsed_days: 0 });
    expect(log!.reviewed_at).toEqual(h.clock.now);
    expect(cardSchedFromJson(log!.state_after as CardSchedJson)).toEqual(expected);
    expect(cardSchedFromJson(log!.state_before as CardSchedJson)).toEqual(before);
  });

  it("is idempotent on the review id", async () => {
    const card = (await note("abate")).cards[0]!;
    const id = crypto.randomUUID();
    const first = await review(card.id, 3, id);
    h.advance(10 * 60_000); // a resend after the 5-minute window still answers
    const again = await review(card.id, 3, id);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ duplicate: true, log_id: id, card: first.body.card });
    expect(await h.db.$count(reviewLogs)).toBe(1);

    const other = (await note("mitigate")).cards[0]!;
    expect((await review(other.id, 3, id)).body).toMatchObject({ error: "review_id_conflict" });
  });

  it("rejects a client clock more than 5 minutes off", async () => {
    const card = (await note("abate")).cards[0]!;
    const res = await review(card.id, 3, undefined, new Date(h.clock.now.getTime() + 6 * 60_000));
    expect(res.status).toBe(422);
    expect(await h.db.$count(reviewLogs)).toBe(0);
  });

  it("404 unknown card, 409 suspended card, 400 bad rating", async () => {
    expect((await review(crypto.randomUUID(), 3)).status).toBe(404);
    const card = (await note("abate")).cards[0]!;
    await h.req("POST", `/cards/${card.id}/suspend`);
    expect((await review(card.id, 3)).status).toBe(409);
    expect((await h.req("POST", "/reviews", { id: crypto.randomUUID(), cardId: card.id, rating: 5 })).status).toBe(400);
  });

  it("buries new/review siblings until tomorrow's rollover", async () => {
    const n = await note("mitigate", { synonym: "alleviate" });
    const [basic, synonym, typing] = n.cards;
    const res = await review(basic!.id, 3);
    expect(res.body.buried.sort()).toEqual([synonym!.id, typing!.id].sort());
    // 10:00 on Dec 3 in Hanoi → buried until the day that starts Dec 4, 04:00.
    expect((await cardRow(synonym!.id)).buried_until).toBe("2026-12-04");
    expect(ids(await next())).toEqual([]);
    h.advance(19 * HOUR); // Dec 4, 05:00
    expect((await next()).counts.new).toBe(2); // synonym + typing are back
  });

  it("the append-only rule is enforced by the database", async () => {
    const card = (await note("abate")).cards[0]!;
    await review(card.id, 3);
    await expect(h.db.update(reviewLogs).set({ rating: 4 })).rejects.toThrow();
    await expect(h.db.delete(reviewLogs)).rejects.toThrow();
    await h.db.update(reviewLogs).set({ undone: true });
  });
});

describe("POST /reviews/undo", () => {
  it("marks the last log undone, restores the card, unburies siblings", async () => {
    const n = await note("mitigate", { synonym: "alleviate" });
    const [basic, synonym] = n.cards;
    const before = await cardRow(basic!.id);
    const r = await review(basic!.id, 4);

    const undo = await h.json<UndoResponse>("POST", "/reviews/undo");
    expect(undo.status).toBe(200);
    expect(undo.body.log_id).toBe(r.body.log_id);
    expect(await cardRow(basic!.id)).toEqual(before);
    expect((await cardRow(synonym!.id)).buried_until).toBeNull();
    const [log] = await h.db.select().from(reviewLogs);
    expect(log!.undone).toBe(true);

    expect((await h.json("POST", "/reviews/undo")).status).toBe(404);
  });

  it("walks back one answer at a time", async () => {
    const card = (await note("abate")).cards[0]!;
    const start = await cardRow(card.id);
    await review(card.id, 3);
    const afterFirst = await cardRow(card.id);
    h.advance(11 * 60_000);
    await review(card.id, 3);
    await h.json("POST", "/reviews/undo");
    expect(await cardRow(card.id)).toEqual(afterFirst);
    await h.json("POST", "/reviews/undo");
    expect(await cardRow(card.id)).toEqual(start);
  });

  it("keeps a burial that another answer on the note still causes", async () => {
    await h.json("PATCH", "/settings", { learn_steps_min: [1, 10] });
    const n = await note("mitigate", { synonym: "alleviate" });
    const [basic, synonym, typing] = n.cards;
    await review(basic!.id, 1); // basic → learning; synonym, typing buried
    h.advance(2 * 60_000);
    await review(basic!.id, 3); // learning card answered again (buries again)
    await h.json("POST", "/reviews/undo");
    expect((await cardRow(synonym!.id)).buried_until).toBe("2026-12-04");
    expect((await cardRow(typing!.id)).buried_until).toBe("2026-12-04");
  });
});

describe("GET /study/counts", () => {
  it("counts each deck with its subdecks, matching /study/next", async () => {
    const sub = (await h.json<DeckDto>("POST", "/decks", { name: "ielts::Cam10" })).body;
    const other = (await h.json<DeckDto>("POST", "/decks", { name: "ielts2" })).body;
    const a = await note("a");
    await note("x", {}, sub.id);
    await note("y", { synonym: "z" }, other.id);
    await review(a.cards[0]!.id, 1); // a/basic → learning; a/typing buried
    h.advance(3 * 60_000); // past the 1-minute step

    const counts = (await h.json<StudyCountsResponse>("GET", "/study/counts")).body;
    expect(counts[deck.id]).toEqual({ learning: 1, review: 0, new: 2 }); // x/basic, x/typing
    expect(counts[sub.id]).toEqual({ learning: 0, review: 0, new: 2 });
    expect(counts[other.id]).toEqual({ learning: 0, review: 0, new: 3 });
    for (const d of [deck, sub, other]) {
      expect(counts[d.id]).toEqual((await next(`?deck=${d.id}`)).counts);
    }
  });

  it("needs a session", async () => {
    h.logout();
    expect((await h.req("GET", "/study/counts")).status).toBe(401);
  });
});

describe("GET /study/next", () => {
  it("learning first, then reviews by due, then new by position; one card per note", async () => {
    const a = await note("a", { synonym: "x" });
    const b = await note("b");
    const c = await note("c");
    // a/basic → learning (Again), due in about a minute.
    await review(a.cards[0]!.id, 1);
    // b/basic → review via Easy.
    await review(b.cards[0]!.id, 4);
    h.advance(3 * 60_000);

    const now = await next();
    expect(now.counts).toEqual({ learning: 1, review: 0, new: 2 }); // c/basic, c/typing; b and a siblings buried
    expect(ids(now)).toEqual([a.cards[0]!.id, c.cards[0]!.id]);

    // b's review comes due after its interval.
    h.advance(20 * DAY); // Easy from new ≈ 8 days (and within the 30-day session)
    await review(a.cards[0]!.id, 4);
    const later = await next();
    expect(later.cards[0]!.card.id).toBe(b.cards[0]!.id);
    expect(later.cards[0]!.note.word).toBe("b");
  });

  it("applies the daily new limit, counting what was learned today", async () => {
    await h.json("PATCH", "/settings", { new_per_day: 2 });
    const notes = [await note("a"), await note("b"), await note("c")];
    expect((await next()).counts.new).toBe(2);
    await review(notes[0]!.cards[0]!.id, 4);
    expect((await next()).counts.new).toBe(1);
    await h.json("POST", "/reviews/undo");
    expect((await next()).counts.new).toBe(2);
  });

  it("filters by deck, including subdecks", async () => {
    const sub = (await h.json<DeckDto>("POST", "/decks", { name: "ielts::Cam10" })).body;
    const other = (await h.json<DeckDto>("POST", "/decks", { name: "ielts2" })).body;
    const x = await note("x", {}, sub.id);
    await note("y", {}, other.id);
    const r = await next(`?deck=${deck.id}`);
    expect(r.cards.map((c) => c.note.word)).toEqual(["x"]);
    expect(r.cards[0]!.card.id).toBe(x.cards[0]!.id);
    expect((await h.req("GET", `/study/next?deck=${crypto.randomUUID()}`)).status).toBe(404);
  });

  it("skips suspended cards and counts down to the next learning step", async () => {
    const a = await note("a");
    await h.req("POST", `/cards/${a.cards[1]!.id}/suspend`);
    await review(a.cards[0]!.id, 3); // → learning, 10-minute step
    const r = await next();
    expect(r.cards).toEqual([]);
    expect(new Date(r.next_learning_due!).getTime()).toBeGreaterThan(h.clock.now.getTime());
    const unsusp = await h.json<CardDto>("POST", `/cards/${a.cards[1]!.id}/unsuspend`);
    expect(unsusp.body.suspended).toBe(false);
  });
});

it("replay(review_logs) rebuilds every card the API wrote", async () => {
  const n = await note("mitigate", { synonym: "alleviate", word_family: "mitigation" });
  const ratings = [3, 1, 3, 3, 2, 4, 1, 3, 3, 4] as const;
  for (const [i, rating] of ratings.entries()) {
    const card = n.cards[i % n.cards.length]!;
    await review(card.id, rating);
    h.advance((i % 3 === 0 ? 2 * DAY : 15 * 60_000) + 7 * HOUR);
    if (i === 5) await h.json("POST", "/reviews/undo");
  }
  for (const card of n.cards) {
    const rows = await h.db.select().from(reviewLogs).where(eq(reviewLogs.card_id, card.id)).orderBy(asc(reviewLogs.reviewed_at));
    if (rows.length === 0) continue;
    const logs: ReviewLog[] = rows.map((r) => ({
      id: r.id,
      card_id: r.card_id,
      rating: r.rating as 1 | 2 | 3 | 4,
      reviewed_at: r.reviewed_at,
      elapsed_days: r.elapsed_days,
      state_before: cardSchedFromJson(r.state_before as CardSchedJson),
      state_after: cardSchedFromJson(r.state_after as CardSchedJson),
      scheduler_version: r.scheduler_version,
      undone: r.undone,
    }));
    expect(replay(logs, DEFAULT_SCHED_CONFIG)).toEqual(toCardSched(await cardRow(card.id)));
  }
  expect(await h.db.$count(reviewLogs, eq(reviewLogs.undone, true))).toBe(1);
});
