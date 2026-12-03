import type { DeckDto } from "shared";

export interface DeckRow {
  deck: DeckDto;
  /** Nesting under the closest existing ancestor deck. */
  depth: number;
  /** Name relative to that ancestor (the full name for a top-level deck). */
  label: string;
}

/** Decks as an indented tree, sorted by full name (`a::b::c`). Missing ancestors are skipped. */
export function deckTree(decks: readonly DeckDto[]): DeckRow[] {
  const sorted = [...decks].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const byName = new Map<string, DeckRow>();
  const rows: DeckRow[] = [];
  for (const deck of sorted) {
    const segments = deck.name.split("::");
    let parent: DeckRow | undefined;
    let parentName = "";
    for (let k = segments.length - 1; k > 0 && !parent; k--) {
      parentName = segments.slice(0, k).join("::");
      parent = byName.get(parentName);
    }
    const row: DeckRow = parent
      ? { deck, depth: parent.depth + 1, label: deck.name.slice(parentName.length + 2) }
      : { deck, depth: 0, label: deck.name };
    byName.set(deck.name, row);
    rows.push(row);
  }
  return rows;
}
