// Ported from Anki: rslib/src/scheduler/states/new.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import type { IntervalKind } from "./interval_kind.js";
import type { RevlogReviewKind } from "./mod.js";

export interface NewState {
  kind: "New";
  position: number;
}

export function interval_kind(_self: NewState): IntervalKind {
  // todo: consider packing the due number in here; it would allow us to restore
  // the original position of cards - though not as cheaply as if it were
  // a card property.
  return { kind: "InSecs", secs: 0 };
}

export function revlog_kind(_self: NewState): RevlogReviewKind {
  return "Learning";
}
