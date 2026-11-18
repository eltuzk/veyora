// Ported from Anki: rslib/src/scheduler/states/normal.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import type { IntervalKind } from "./interval_kind.js";
import * as learning from "./learning.js";
import type { LearnState } from "./learning.js";
import type { RevlogReviewKind, SchedulingStates, StateContext } from "./mod.js";
import * as new_ from "./new.js";
import type { NewState } from "./new.js";
import * as relearning from "./relearning.js";
import type { RelearnState } from "./relearning.js";
import * as review from "./review.js";
import type { ReviewState } from "./review.js";

export type NormalState = NewState | LearnState | ReviewState | RelearnState;

export function interval_kind(self: NormalState): IntervalKind {
  switch (self.kind) {
    case "New":
      return new_.interval_kind(self);
    case "Learning":
      return learning.interval_kind(self);
    case "Review":
      return review.interval_kind(self);
    case "Relearning":
      return relearning.interval_kind(self);
  }
}

export function revlog_kind(self: NormalState): RevlogReviewKind {
  switch (self.kind) {
    case "New":
      return new_.revlog_kind(self);
    case "Learning":
      return learning.revlog_kind(self);
    case "Review":
      return review.revlog_kind(self);
    case "Relearning":
      return relearning.revlog_kind(self);
  }
}

export function next_states(self: NormalState, ctx: StateContext): SchedulingStates {
  switch (self.kind) {
    case "New": {
      // New state acts like answering a failed learning card
      const next_states = learning.next_states(
        {
          kind: "Learning",
          remaining_steps: ctx.steps.remaining_for_failed(),
          scheduled_secs: 0,
          elapsed_secs: 0,
          memory_state: null,
        },
        ctx,
      );
      // .. but with current as New, not Learning
      return { ...next_states, current: self };
    }
    case "Learning":
      return learning.next_states(self, ctx);
    case "Review":
      return review.next_states(self, ctx);
    case "Relearning":
      return relearning.next_states(self, ctx);
  }
}

export function review_state(self: NormalState): ReviewState | null {
  switch (self.kind) {
    case "New":
      return null;
    case "Learning":
      return null;
    case "Review":
      return self;
    case "Relearning":
      return self.review;
  }
}

export function leeched(self: NormalState): boolean {
  return review_state(self)?.leeched ?? false;
}

/** Returns the position if it's a [NewState]. (From mod.rs `CardState::new_position`.) */
export function new_position(self: NormalState): number | null {
  return self.kind === "New" ? self.position : null;
}
