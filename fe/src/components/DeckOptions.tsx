import type { DeckDto } from "shared";
import { deckTree } from "../lib/decks.js";

/** One `<option>` per deck, indented as a tree (non-breaking spaces: plain ones collapse in `<option>`). */
export function DeckOptions({ decks }: { decks: readonly DeckDto[] | undefined }) {
  return deckTree(decks ?? []).map(({ deck, depth, label }) => (
    <option key={deck.id} value={deck.id}>
      {"\u00a0\u00a0".repeat(depth) + label}
    </option>
  ));
}
