// Test helpers for the Anki-ported tests. Equivalent of Rust's
// `let CardState::Normal(NormalState::X(s)) = state else { panic!() }`.
import { expect } from "vitest";
import type { CardState } from "../../src/states/mod.js";

export function expectKind<K extends CardState["kind"]>(
  state: CardState,
  kind: K,
): Extract<CardState, { kind: K }> {
  expect(state.kind).toBe(kind);
  return state as Extract<CardState, { kind: K }>;
}
