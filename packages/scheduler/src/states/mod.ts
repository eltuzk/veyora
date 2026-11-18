// Ported from Anki: rslib/src/scheduler/states/mod.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
// Not ported: `FilteredState` / `PreviewState` / `ReschedulingFilterState` (no
// filtered decks in the MVP), so `CardState` is just `NormalState`; and the
// `load_balancer_ctx`, `in_filtered_deck`, `preview_delays` context fields.
//
// The SM-2 fields (ease, multipliers, graduating intervals) are kept: Anki's own
// tests for learning.rs, review.rs and relearning.rs run with
// `fsrs_next_states: None`, so dropping those branches would mean dropping the
// answer key. The app always passes `fsrs_next_states`, so they never run there.
import type { NextStates } from "../fsrs/next_states.js";
import { clamp, f32 } from "../rust.js";
import { with_review_fuzz } from "./fuzz.js";
import type { NormalState } from "./normal.js";
import { LearningSteps } from "./steps.js";

export type { NormalState } from "./normal.js";
export type CardState = NormalState;

/** Info required during state transitions. */
export interface StateContextFields {
  /**
   * In range `0.0..1.0`. Used to pick the final interval from the fuzz
   * range.
   */
  fuzz_factor: number | null;
  fsrs_next_states: NextStates | null;
  fsrs_short_term_with_steps_enabled: boolean;
  fsrs_allow_short_term: boolean;
  // learning
  steps: LearningSteps;
  graduating_interval_good: number;
  graduating_interval_easy: number;
  initial_ease_factor: number;

  // reviewing
  hard_multiplier: number;
  easy_multiplier: number;
  interval_multiplier: number;
  maximum_review_interval: number;
  leech_threshold: number;

  // relearning
  relearn_steps: LearningSteps;
  lapse_multiplier: number;
  minimum_lapse_interval: number;
}

export class StateContext implements StateContextFields {
  fuzz_factor!: number | null;
  fsrs_next_states!: NextStates | null;
  fsrs_short_term_with_steps_enabled!: boolean;
  fsrs_allow_short_term!: boolean;
  steps!: LearningSteps;
  graduating_interval_good!: number;
  graduating_interval_easy!: number;
  initial_ease_factor!: number;
  hard_multiplier!: number;
  easy_multiplier!: number;
  interval_multiplier!: number;
  maximum_review_interval!: number;
  leech_threshold!: number;
  relearn_steps!: LearningSteps;
  lapse_multiplier!: number;
  minimum_lapse_interval!: number;

  constructor(fields: StateContextFields) {
    Object.assign(this, fields);
  }

  /** Rust struct update syntax: `StateContext { field: x, ..ctx }`. */
  with(overrides: Partial<StateContextFields>): StateContext {
    return new StateContext({ ...this, ...overrides });
  }

  /**
   * Return the minimum and maximum review intervals.
   * - `maximum` is `self.maximum_review_interval`, but at least 1.
   * - `minimum` is as passed, but at least 1, and at most `maximum`.
   */
  min_and_max_review_intervals(minimum: number): [number, number] {
    const maximum = Math.max(this.maximum_review_interval, 1);
    minimum = clamp(minimum, 1, maximum);
    return [minimum, maximum];
  }

  /** Apply fuzz, respecting the passed bounds. (From fuzz.rs.) */
  with_review_fuzz(interval: number, minimum: number, maximum: number): number {
    return with_review_fuzz(this.fuzz_factor, interval, minimum, maximum);
  }

  static defaults_for_testing(): StateContext {
    return new StateContext({
      fuzz_factor: null,
      steps: LearningSteps.new([1.0, 10.0]),
      graduating_interval_good: 1,
      graduating_interval_easy: 4,
      initial_ease_factor: 2.5,
      hard_multiplier: f32(1.2),
      easy_multiplier: f32(1.3),
      interval_multiplier: 1.0,
      maximum_review_interval: 36500,
      leech_threshold: 8,
      relearn_steps: LearningSteps.new([10.0]),
      lapse_multiplier: 0.0,
      minimum_lapse_interval: 1,
      fsrs_next_states: null,
      fsrs_short_term_with_steps_enabled: false,
      fsrs_allow_short_term: false,
    });
  }
}

export interface SchedulingStates {
  current: CardState;
  again: CardState;
  hard: CardState;
  good: CardState;
  easy: CardState;
}

export type RevlogReviewKind = "Learning" | "Review" | "Relearning" | "Filtered" | "Manual" | "Rescheduled";

export { review_state, leeched, interval_kind, revlog_kind, next_states } from "./normal.js";
