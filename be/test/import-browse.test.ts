import { beforeEach, describe, expect, it } from "vitest";
import type { DeckDto, NoteImportResponse, NoteWithCardsDto } from "shared";
import { harness, type Harness } from "./harness.js";

let h: Harness;
let deck: DeckDto;
beforeEach(async () => {
  h = await harness();
  await h.login();
  deck = (await h.json<DeckDto>("POST", "/decks", { name: "ielts vocab::Cam10" })).body;
});

const CSV = [
  "word;ipa;meaning;example;example_translated;synonym;word_family;source;tags",
  "abate;/əˈbeɪt/;giảm bớt;The storm abated.;Cơn bão dịu đi.;subside;;Cam10;verb",
  "deteriorate;;xấu đi;;;;deterioration (n);Cam10;",
  ";missing word",
  "Abate;dup in file",
].join("\n");

describe("POST /notes/import", () => {
  it("dry run reports without writing; import creates notes and cards in file order", async () => {
    const dry = await h.json<NoteImportResponse>("POST", "/notes/import", { deck_id: deck.id, csv: CSV, dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.body).toEqual({
      dry_run: true,
      imported: 2,
      cards: 6, // abate: basic, synonym, typing; deteriorate: basic, word_family, typing
      header: true,
      unknown_columns: [],
      errors: [
        { line: 4, word: "", error: "missing_word" },
        { line: 5, word: "Abate", error: "duplicate_in_file" },
      ],
    });
    expect((await h.json<NoteWithCardsDto[]>("GET", "/notes")).body).toHaveLength(0);

    const res = await h.json<NoteImportResponse>("POST", "/notes/import", { deck_id: deck.id, csv: CSV });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ dry_run: false, imported: 2, cards: 6 });
    const list = (await h.json<NoteWithCardsDto[]>("GET", "/notes")).body;
    expect(list.map((n) => n.note.word)).toEqual(["deteriorate", "abate"]); // newest first
    const abate = list[1]!;
    expect(abate.note).toMatchObject({ meaning: "giảm bớt", synonym: "subside", tags: ["verb"], audio_status: "pending" });
    expect(abate.cards.map((c) => c.template)).toEqual(["basic", "synonym", "typing"]);
    // One new position per note, in file order.
    expect(new Set(abate.cards.map((c) => c.new_position)).size).toBe(1);
    expect(list[0]!.cards[0]!.new_position).toBe(abate.cards[0]!.new_position + 1);
  });

  it("skips words already in the deck unless allow_duplicates", async () => {
    await h.json("POST", "/notes", { deck_id: deck.id, word: "ABATE" });
    const res = await h.json<NoteImportResponse>("POST", "/notes/import", { deck_id: deck.id, csv: "abate\nnew word\n" });
    expect(res.body.imported).toBe(1);
    expect(res.body.errors).toEqual([{ line: 1, word: "abate", error: "duplicate" }]);
    const again = await h.json<NoteImportResponse>("POST", "/notes/import", {
      deck_id: deck.id,
      csv: "abate\n",
      allow_duplicates: true,
    });
    expect(again.body).toMatchObject({ imported: 1, errors: [] });
    // Another deck is not a duplicate.
    const other = (await h.json<DeckDto>("POST", "/decks", { name: "other" })).body;
    expect((await h.json<NoteImportResponse>("POST", "/notes/import", { deck_id: other.id, csv: "abate" })).body.imported).toBe(1);
  });

  it("validates the request", async () => {
    expect((await h.json("POST", "/notes/import", { deck_id: deck.id, csv: "" })).status).toBe(400);
    const missing = await h.json("POST", "/notes/import", { deck_id: "00000000-0000-4000-8000-000000000000", csv: "a" });
    expect(missing).toMatchObject({ status: 422, body: { error: "deck_not_found" } });
    const many = Array.from({ length: 5001 }, (_, i) => `w${i}`).join("\n");
    expect((await h.json("POST", "/notes/import", { deck_id: deck.id, csv: many })).body).toMatchObject({
      error: "too_many_rows",
    });
    h.logout();
    expect((await h.req("POST", "/notes/import", { deck_id: deck.id, csv: "a" })).status).toBe(401);
  });
});

describe("GET /notes (Browse)", () => {
  it("filters by deck with subdecks, text, tag and card state, with a total count", async () => {
    const sub = (await h.json<DeckDto>("POST", "/decks", { name: "ielts vocab::Cam10::Reading" })).body;
    const lookalike = (await h.json<DeckDto>("POST", "/decks", { name: "ielts vocab::Cam100" })).body;
    await h.json("POST", "/notes", { deck_id: deck.id, word: "abate", tags: ["verb"], source: "Cam10-T2" });
    const sus = await h.json<NoteWithCardsDto>("POST", "/notes", { deck_id: sub.id, word: "erode", synonym: "wear away" });
    await h.json("POST", "/notes", { deck_id: lookalike.id, word: "other" });

    const words = async (query: string) => {
      const res = await h.req("GET", `/notes?${query}`);
      const body = (await res.json()) as NoteWithCardsDto[];
      return { words: body.map((n) => n.note.word).sort(), total: res.headers.get("x-total-count") };
    };
    expect(await words(`deck=${deck.id}`)).toEqual({ words: ["abate", "erode"], total: "2" });
    expect((await words(`deck=${sub.id}`)).words).toEqual(["erode"]);
    expect((await words("q=wear")).words).toEqual(["erode"]);
    expect((await words("q=cam10-t")).words).toEqual(["abate"]);
    expect((await words("tag=verb")).words).toEqual(["abate"]);

    await h.req("POST", `/cards/${sus.body.cards[0]!.id}/suspend`);
    expect((await words("card=suspended")).words).toEqual(["erode"]);
    // erode still has unsuspended new cards.
    expect((await words("card=new")).words).toEqual(["abate", "erode", "other"]);
    expect((await words("card=review")).words).toEqual([]);
    expect(await words("limit=1")).toMatchObject({ total: "3" });

    expect((await h.req("GET", "/notes?card=bogus")).status).toBe(400);
    expect((await h.req("GET", "/notes?deck=00000000-0000-4000-8000-000000000000")).status).toBe(400);
  });
});
