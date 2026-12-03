import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DeckDto, NoteWithCardsDto } from "shared";
import { notes } from "../src/db/schema.js";
import { harness, type Harness } from "./harness.js";

let h: Harness;
let deck: DeckDto;
beforeEach(async () => {
  h = await harness();
  await h.login();
  deck = (await h.json<DeckDto>("POST", "/decks", { name: "ielts vocab::Cam10-Test2-P1" })).body;
});

const templates = (n: NoteWithCardsDto) => n.cards.map((c) => c.template);

describe("decks", () => {
  it("create, list, rename; names are unique", async () => {
    expect((await h.req("POST", "/decks", { name: "ielts vocab::Cam10-Test2-P1" })).status).toBe(409);
    expect((await h.req("POST", "/decks", { name: "a:: ::b" })).status).toBe(400);
    const renamed = await h.json<DeckDto>("PATCH", `/decks/${deck.id}`, { name: "ielts vocab::Cam11" });
    expect(renamed.body.name).toBe("ielts vocab::Cam11");
    const list = await h.json<DeckDto[]>("GET", "/decks");
    expect(list.body.map((d) => d.name)).toEqual(["ielts vocab::Cam11"]);
    expect((await h.req("GET", "/decks/not-a-uuid")).status).toBe(404);
  });

  it("only an empty deck can be deleted", async () => {
    const note = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: "abate" });
    expect((await h.json("DELETE", `/decks/${deck.id}`)).body).toMatchObject({ error: "deck_not_empty" });
    expect((await h.req("DELETE", `/notes/${note.body.note.id}`)).status).toBe(204);
    expect((await h.req("DELETE", `/decks/${deck.id}`)).status).toBe(204);
    expect((await h.req("GET", `/decks/${deck.id}`)).status).toBe(404);
  });
});

describe("notes and card generation", () => {
  it("basic and typing always; synonym/word_family only with data; dictation only with audio", async () => {
    const plain = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: " abate " });
    expect(plain.status).toBe(201);
    expect(plain.body.note.word).toBe("abate");
    expect(plain.body.note.audio_status).toBe("pending");
    expect(templates(plain.body)).toEqual(["basic", "typing"]);
    expect(plain.body.cards.every((c) => c.queue_state === "new" && c.reps === 0)).toBe(true);

    const full = await h.json<NoteWithCardsDto>("POST", "/notes", {
      deck_id: deck.id,
      word: "mitigate",
      synonym: "alleviate",
      word_family: "mitigation (n)",
    });
    expect(templates(full.body)).toEqual(["basic", "synonym", "word_family", "typing"]);
    // New positions follow creation order; a note's cards share one.
    const pos = (n: NoteWithCardsDto) => [...new Set(n.cards.map((c) => c.new_position))];
    expect(pos(plain.body)).toEqual([0]);
    expect(pos(full.body)).toEqual([1]);
  });

  it("only enabled templates are generated", async () => {
    await h.json("PATCH", "/settings", { enabled_templates: ["synonym"] });
    const n = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: "x", synonym: "y" });
    expect(templates(n.body)).toEqual(["synonym"]);
  });

  it("editing adds newly qualified cards and keeps old ones", async () => {
    const n = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: "abate", synonym: "subside" });
    const id = n.body.note.id;
    const edited = await h.json<NoteWithCardsDto>("PATCH", `/notes/${id}`, { synonym: "", word_family: "abatement (n)" });
    expect(templates(edited.body)).toEqual(["basic", "synonym", "word_family", "typing"]);
    expect(edited.body.note.synonym).toBe("");
  });

  it("a changed word resets the audio; other edits keep it", async () => {
    const n = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: "abate" });
    const id = n.body.note.id;
    await h.db.update(notes).set({ audio_status: "ok", audio_word_path: "media/abate.mp3" }).where(eq(notes.id, id));
    const same = await h.json<NoteWithCardsDto>("PATCH", `/notes/${id}`, { word: "abate", meaning: "giảm" });
    expect(same.body.note).toMatchObject({ audio_status: "ok", has_audio: true, meaning: "giảm" });
    // With audio, the dictation card appears on the next edit.
    expect(templates(same.body)).toEqual(["basic", "typing", "dictation"]);
    const changed = await h.json<NoteWithCardsDto>("PATCH", `/notes/${id}`, { word: "abatement" });
    expect(changed.body.note).toMatchObject({ audio_status: "pending", has_audio: false });
  });

  it("validates input", async () => {
    expect((await h.req("POST", "/notes", { deck_id: deck.id, word: "" })).status).toBe(400);
    expect((await h.req("POST", "/notes", { deck_id: deck.id, word: "a", bogus: 1 })).status).toBe(400);
    const missing = await h.json("POST", "/notes", { deck_id: "00000000-0000-4000-8000-000000000000", word: "a" });
    expect(missing).toMatchObject({ status: 422, body: { error: "deck_not_found" } });
    const bad = await h.req("POST", "/notes", undefined, { "content-type": "application/json" });
    expect(bad.status).toBe(400);
  });

  it("lists by deck and search text (LIKE wildcards are literal)", async () => {
    await h.json("POST", "/notes", { deck_id: deck.id, word: "abate", meaning: "giảm bớt" });
    await h.json("POST", "/notes", { deck_id: deck.id, word: "100%" });
    const hit = await h.json<NoteWithCardsDto[]>("GET", `/notes?deck=${deck.id}&q=GIẢM`);
    expect(hit.body.map((n) => n.note.word)).toEqual(["abate"]);
    const pct = await h.json<NoteWithCardsDto[]>("GET", `/notes?q=%25`);
    expect(pct.body.map((n) => n.note.word)).toEqual(["100%"]);
    const all = await h.json<NoteWithCardsDto[]>("GET", "/notes");
    expect(all.body).toHaveLength(2);
    expect(all.body[0]!.cards).toHaveLength(2);
  });

  it("a reviewed note cannot be deleted", async () => {
    const n = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: deck.id, word: "abate" });
    await h.json("POST", "/reviews", {
      id: crypto.randomUUID(),
      cardId: n.body.cards[0]!.id,
      rating: 3,
      reviewedAt: h.clock.now.toISOString(),
      durationMs: 1000,
    });
    expect((await h.json("DELETE", `/notes/${n.body.note.id}`)).body).toMatchObject({ error: "note_has_reviews" });
  });
});
