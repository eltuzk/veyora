// Ported from Anki: rslib/src/scheduler/states/interval_kind.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { as_i32 } from "../rust.js";

export type IntervalKind = { kind: "InSecs"; secs: number } | { kind: "InDays"; days: number };

/** Convert seconds-based intervals that pass the day barrier into days. */
export function maybe_as_days(self: IntervalKind, secs_until_rollover: number): IntervalKind {
  switch (self.kind) {
    case "InSecs": {
      const secs = self.secs;
      if (secs >= secs_until_rollover) {
        return { kind: "InDays", days: Math.floor((secs - secs_until_rollover) / 86_400) + 1 };
      } else {
        return { kind: "InSecs", secs };
      }
    }
    default:
      return self;
  }
}

export function as_seconds(self: IntervalKind): number {
  switch (self.kind) {
    case "InSecs":
      return self.secs;
    case "InDays":
      return Math.min(self.days * 86_400, 4_294_967_295);
  }
}

export function as_revlog_interval(self: IntervalKind): number {
  switch (self.kind) {
    case "InDays":
      return as_i32(self.days);
    case "InSecs":
      return -Math.min(self.secs, 2_147_483_647);
  }
}
