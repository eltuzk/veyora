// Glue between the database card and the ported state machine. Follows Anki's
// rslib/src/scheduler/answering/{mod,current,learning,review,relearning}.rs
// @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
//
// Differences from Anki, on purpose:
// - Card fields live in `CardSched` (our `cards` table), dates are instants.
// - LearnState.elapsed_secs = now - last_review_at. Anki reconstructs the last
//   answer time from `due`; it is not used by next_states either way.
// - Leech action is Anki's default, TagOnly: the card is flagged, not suspended.
// - `fsrs_short_term_with_steps` is Anki's default (false); not configurable.
import { computeNextStates, DEFAULT_WEIGHTS } from "./fsrs/next_states.js";
import type { MemoryState } from "./fsrs/next_states.js";
import { dayIndex, dayStart } from "./day.js";
import { get_fuzz_factor, get_fuzz_seed, random_range } from "./fuzz_seed.js";
import { as_u32, f32 } from "./rust.js";
import { maybe_as_days } from "./states/interval_kind.js";
import type { IntervalKind } from "./states/interval_kind.js";
import { StateContext } from "./states/mod.js";
import type { CardState, SchedulingStates } from "./states/mod.js";
import * as normal from "./states/normal.js";
import { INITIAL_EASE_FACTOR } from "./states/review.js";
import { LearningSteps } from "./states/steps.js";
import type { CardSched, Rating, ReviewLog, ReviewLogDraft, SchedConfig } from "./types.js";

export const SCHEDULER_VERSION = "veyora-scheduler/1 anki@0302650 ts-fsrs@6.0.0";

function memory_of(card: CardSched): MemoryState | null {
  return card.stability !== null && card.difficulty !== null
    ? { stability: card.stability, difficulty: card.difficulty }
    : null;
}

/** Deep copy of a card (its only nested values are Dates). */
function cloneCard(card: CardSched): CardSched {
  return {
    ...card,
    due: new Date(card.due.getTime()),
    last_review_at: card.last_review_at === null ? null : new Date(card.last_review_at.getTime()),
  };
}

function secs(ms: number): number {
  return Math.floor(ms / 1000);
}

/** `TimestampSecs::elapsed_days_since`: whole days between two instants, never negative. */
function elapsed_days_since(later: Date, earlier: Date): number {
  return Math.floor(Math.max(secs(later.getTime()) - secs(earlier.getTime()), 0) / 86_400);
}

/**
 * Day values for one answer, like Anki's `SchedTimingToday`. Computed once per
 * answer: each `dayIndex` / `nextDayAt` call looks up the timezone offset via Intl.
 */
interface Timing {
  now: Date;
  today: number;
  next_day_at: Date;
  secs_until_rollover: number;
}

function timing(now: Date, cfg: SchedConfig): Timing {
  const today = dayIndex(now, cfg);
  const next_day_at = dayStart(today + 1, cfg); // = nextDayAt(now, cfg)
  return { now, today, next_day_at, secs_until_rollover: secs(next_day_at.getTime()) - secs(now.getTime()) };
}

function elapsedDays(card: CardSched, t: Timing): number {
  return card.last_review_at ? elapsed_days_since(t.next_day_at, card.last_review_at) : 0;
}

/** Days passed to FSRS, exactly as `card_state_updater` computes `days_elapsed`. */
export function fsrsElapsedDays(card: CardSched, now: Date, cfg: SchedConfig): number {
  return elapsedDays(card, timing(now, cfg));
}

/** `CardStateUpdater::current_card_state` / `normal_study_state` (normal decks only). */
export function currentCardState(card: CardSched, now: Date, cfg: SchedConfig): CardState {
  return currentCardStateAt(card, timing(now, cfg), cfg);
}

function currentCardStateAt(card: CardSched, t: Timing, cfg: SchedConfig): CardState {
  const now = t.now;
  const today = t.today;
  const memory_state = memory_of(card);
  const elapsed_secs = card.last_review_at
    ? as_u32(secs(now.getTime()) - secs(card.last_review_at.getTime()))
    : 0;
  switch (card.queue_state) {
    case "new":
      return { kind: "New", position: Math.max(card.new_position, 0) };
    case "learning":
      return {
        kind: "Learning",
        scheduled_secs: LearningSteps.new(cfg.learn_steps_min).current_delay_secs(card.remaining_steps),
        remaining_steps: card.remaining_steps,
        elapsed_secs,
        memory_state,
      };
    case "review": {
      // if not in a filtered deck, ensure due time is not before today
      const due = Math.min(dayIndex(card.due, cfg), today);
      return {
        kind: "Review",
        scheduled_days: card.scheduled_days,
        elapsed_days: as_u32(Math.max(card.scheduled_days - (due - today), 0)),
        ease_factor: INITIAL_EASE_FACTOR,
        lapses: card.lapses,
        leeched: false,
        memory_state,
      };
    }
    case "relearning":
      return {
        kind: "Relearning",
        learning: {
          kind: "Learning",
          scheduled_secs: LearningSteps.new(cfg.relearn_steps_min).current_delay_secs(card.remaining_steps),
          elapsed_secs,
          remaining_steps: card.remaining_steps,
          memory_state,
        },
        review: {
          kind: "Review",
          scheduled_days: card.scheduled_days,
          elapsed_days: card.scheduled_days,
          ease_factor: INITIAL_EASE_FACTOR,
          lapses: card.lapses,
          leeched: false,
          memory_state,
        },
      };
  }
}

/**
 * SM-2 settings of Anki's default deck config (rslib/src/deckconfig/mod.rs, DEFAULT_DECK_CONFIG_INNER).
 * FSRS never reads them; they are here so the ported states/ code runs unchanged.
 * (`StateContext.defaults_for_testing` in states/mod.ts repeats them because it is a
 * line-by-line port of Anki's test helper.)
 */
const SM2_DEFAULTS = {
  graduating_interval_good: 1,
  graduating_interval_easy: 4,
  initial_ease_factor: INITIAL_EASE_FACTOR,
  hard_multiplier: f32(1.2),
  easy_multiplier: f32(1.3),
  interval_multiplier: 1.0,
  lapse_multiplier: 0.0,
  minimum_lapse_interval: 1,
} as const;

/** `CardStateUpdater::state_context`, with FSRS always enabled. */
export function stateContext(card: CardSched, now: Date, cfg: SchedConfig): StateContext {
  const t = timing(now, cfg);
  return stateContextAt(card, elapsedDays(card, t), cfg);
}

function stateContextAt(card: CardSched, elapsed_days: number, cfg: SchedConfig): StateContext {
  // Like Anki, empty params mean "use the defaults" (a Postgres real[] may be `{}`, not NULL).
  const weights = cfg.fsrs_weights && cfg.fsrs_weights.length > 0 ? cfg.fsrs_weights : DEFAULT_WEIGHTS;
  const memory = memory_of(card);
  if (memory === null && card.queue_state !== "new") {
    // Anki rebuilds the memory state from the revlog here. The scheduler has no
    // access to logs, so fail loudly instead of scheduling the card as brand new;
    // the caller should rebuild it with `replay`.
    throw new Error(`card ${card.id} is ${card.queue_state} but has no FSRS memory state; rebuild it with replay()`);
  }
  const fsrs_next_states = computeNextStates(memory, elapsed_days, cfg.desired_retention, weights);
  const fsrs_allow_short_term = weights.length >= 19 ? weights[17]! > 0.0 && weights[18]! > 0.0 : false;
  return new StateContext({
    fuzz_factor: get_fuzz_factor(get_fuzz_seed(card.id, card.reps)),
    fsrs_next_states,
    fsrs_short_term_with_steps_enabled: false,
    fsrs_allow_short_term,
    steps: LearningSteps.new(cfg.learn_steps_min),
    ...SM2_DEFAULTS,
    maximum_review_interval: cfg.max_interval,
    leech_threshold: cfg.leech_threshold,
    relearn_steps: LearningSteps.new(cfg.relearn_steps_min),
  });
}

/** Add up to 25% increase to seconds, but no more than 5 minutes. (answering/learning.rs) */
function learning_ivl_with_fuzz(seed: number | null, secs_: number): number {
  if (seed !== null) {
    const upper_exclusive = secs_ + as_u32(Math.floor(Math.min(f32(f32(secs_) * 0.25), 300.0)));
    if (secs_ >= upper_exclusive) {
      return secs_;
    } else {
      return random_range(seed, secs_, upper_exclusive);
    }
  } else {
    return secs_;
  }
}

/** `apply_normal_study_state` + `apply_{learning,review,relearning}_state`. */
function applyState(card: CardSched, next: CardState, t: Timing, cfg: SchedConfig): CardSched {
  const { now, today, secs_until_rollover } = t;
  const fuzz_seed = get_fuzz_seed(card.id, card.reps);
  const out: CardSched = {
    ...card,
    reps: card.reps + 1,
    last_review_at: now,
    leeched: card.leeched || normal.leeched(next),
  };

  const learningDue = (scheduled_secs: number): Date => {
    const interval = maybe_as_days({ kind: "InSecs", secs: scheduled_secs }, secs_until_rollover);
    return interval.kind === "InSecs"
      ? new Date(now.getTime() + learning_ivl_with_fuzz(fuzz_seed, interval.secs) * 1000)
      : dayStart(today + interval.days, cfg);
  };

  switch (next.kind) {
    case "New":
      return { ...out, queue_state: "new", new_position: next.position, stability: null, difficulty: null };
    case "Learning":
      return {
        ...out,
        queue_state: "learning",
        remaining_steps: next.remaining_steps,
        stability: next.memory_state?.stability ?? null,
        difficulty: next.memory_state?.difficulty ?? null,
        due: learningDue(next.scheduled_secs),
      };
    case "Review":
      return {
        ...out,
        queue_state: "review",
        scheduled_days: next.scheduled_days,
        due: dayStart(today + next.scheduled_days, cfg),
        lapses: next.lapses,
        remaining_steps: 0,
        stability: next.memory_state?.stability ?? null,
        difficulty: next.memory_state?.difficulty ?? null,
      };
    case "Relearning":
      return {
        ...out,
        queue_state: "relearning",
        scheduled_days: next.review.scheduled_days,
        remaining_steps: next.learning.remaining_steps,
        lapses: next.review.lapses,
        stability: next.learning.memory_state?.stability ?? null,
        difficulty: next.learning.memory_state?.difficulty ?? null,
        due: learningDue(next.learning.scheduled_secs),
      };
  }
}

function pick(states: SchedulingStates, rating: Rating): CardState {
  switch (rating) {
    case 1:
      return states.again;
    case 2:
      return states.hard;
    case 3:
      return states.good;
    case 4:
      return states.easy;
  }
}

/** The card after each of the 4 answers. Used for the button labels too. */
export function getSchedulingStates(card: CardSched, now: Date, cfg: SchedConfig): Record<Rating, CardSched> {
  const t = timing(now, cfg);
  const states = schedulingStatesAt(card, t, elapsedDays(card, t), cfg);
  return {
    1: applyState(card, pick(states, 1), t, cfg),
    2: applyState(card, pick(states, 2), t, cfg),
    3: applyState(card, pick(states, 3), t, cfg),
    4: applyState(card, pick(states, 4), t, cfg),
  };
}

function schedulingStatesAt(card: CardSched, t: Timing, elapsed_days: number, cfg: SchedConfig): SchedulingStates {
  return normal.next_states(currentCardStateAt(card, t, cfg), stateContextAt(card, elapsed_days, cfg));
}

export function answerCard(
  card: CardSched,
  rating: Rating,
  now: Date,
  cfg: SchedConfig,
): { card: CardSched; log: ReviewLogDraft } {
  // Same result as getSchedulingStates(card, now, cfg)[rating], but only the chosen
  // answer is applied (replay calls this once per logged review).
  const t = timing(now, cfg);
  const elapsed_days = elapsedDays(card, t);
  const next = applyState(card, pick(schedulingStatesAt(card, t, elapsed_days, cfg), rating), t, cfg);
  return {
    card: next,
    log: {
      card_id: card.id,
      rating,
      reviewed_at: now,
      elapsed_days,
      // Copies: the log must not change if the caller later mutates either card.
      state_before: cloneCard(card),
      state_after: cloneCard(next),
      scheduler_version: SCHEDULER_VERSION,
    },
  };
}

/**
 * Rebuild a card from its review history: start from the earliest log's
 * `state_before` and re-answer every non-undone review in time order.
 * If every review was undone, the card is back at that first `state_before`.
 */
export function replay(logs: readonly ReviewLog[], cfg: SchedConfig): CardSched {
  const ordered = logs
    .map((log, i) => ({ log, i }))
    .sort((a, b) => a.log.reviewed_at.getTime() - b.log.reviewed_at.getTime() || a.i - b.i)
    .map(({ log }) => log);
  const first = ordered[0];
  if (!first) throw new Error("replay: no reviews to replay");
  let card = cloneCard(first.state_before);
  for (const log of ordered) {
    if (log.undone) continue;
    card = answerCard(card, log.rating, log.reviewed_at, cfg).card;
  }
  return card;
}

/**
 * Interval to show on an answer button, as Anki describes it: seconds for an
 * intraday learning step, whole days for anything due on a later day
 * (review cards and learning steps that crossed the rollover).
 */
export function nextInterval(next: CardSched, now: Date, cfg: SchedConfig): IntervalKind {
  const days = dayIndex(next.due, cfg) - dayIndex(now, cfg);
  if (days > 0) return { kind: "InDays", days };
  return { kind: "InSecs", secs: Math.max(0, Math.round((next.due.getTime() - now.getTime()) / 1000)) };
}
