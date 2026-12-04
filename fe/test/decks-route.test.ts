import type { DeckDto } from "shared";
import { describe, expect, it } from "vitest";
import { deckTree } from "../src/lib/decks.js";
import { href, parseRoute } from "../src/lib/route.js";

const deck = (name: string): DeckDto => ({ id: name, name, created_at: "" });

describe("deckTree", () => {
  it("indents under the closest existing ancestor", () => {
    const rows = deckTree([deck("ielts::Cam10::Academic"), deck("ielts"), deck("b"), deck("ielts::Cam11"), deck("x::y")]);
    expect(rows.map((r) => [r.deck.name, r.depth, r.label])).toEqual([
      ["b", 0, "b"],
      ["ielts", 0, "ielts"],
      ["ielts::Cam10::Academic", 1, "Cam10::Academic"],
      ["ielts::Cam11", 1, "Cam11"],
      ["x::y", 0, "x::y"],
    ]);
  });
});

describe("routes", () => {
  it("round-trips through the hash", () => {
    for (const r of [
      { name: "decks" },
      { name: "study", deckId: undefined },
      { name: "study", deckId: "00000000-0000-4000-8000-000000000001" },
      { name: "add", deckId: undefined },
      { name: "add", deckId: "abc" },
      { name: "browse", deckId: undefined },
      { name: "browse", deckId: "abc" },
      { name: "import", deckId: "abc" },
      { name: "settings" },
    ] as const) {
      expect(parseRoute(href(r))).toEqual(r);
    }
    expect(parseRoute("")).toEqual({ name: "decks" });
    expect(parseRoute("#/nowhere")).toEqual({ name: "decks" });
  });
});
