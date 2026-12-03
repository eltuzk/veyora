// Layer 1: FSRS-6 memory model (docs/SPEC.md, "Tầng 1").
// Produces the same shape as `fsrs::NextStates`, which Anki feeds into the
// states/ code as `ctx.fsrs_next_states`.
import { FSRS6Algorithm, FSRS6_DEFAULT_WEIGHTS, FSRS6_MODEL_BOUNDS } from "ts-fsrs/models/fsrs-6";
import { f32 } from "../rust.js";

export interface MemoryState {
  stability: number;
  difficulty: number;
}

export interface ItemState {
  memory: MemoryState;
  /** Raw interval in days. NOT rounded: Anki rounds and fuzzes it in layer 2. */
  interval: number;
}

export interface NextStates {
  again: ItemState;
  hard: ItemState;
  good: ItemState;
  easy: ItemState;
}

export const DEFAULT_WEIGHTS: readonly number[] = FSRS6_DEFAULT_WEIGHTS;

// Bounds used by fsrs-rs (`simulation.rs`): S_MIN = 0.0001, S_MAX = 36500.
const S_MIN = 0.0001;
const S_MAX = 36500;

/**
 * Unrounded FSRS-6 interval: the inverse of the forgetting curve.
 * Mirrors `next_interval_scalar` in fsrs-rs `model_v6.rs`, which (unlike
 * ts-fsrs `next_interval`) does not round. Returned as f32 like fsrs-rs.
 */
export function next_interval_raw(
  stability: number,
  desiredRetention: number,
  weights: readonly number[],
): number {
  const s = Math.max(stability, S_MIN);
  const dr = Math.min(Math.max(desiredRetention, 0.0001), 0.9999);
  const decay = -weights[20]!;
  const factor = Math.pow(0.9, 1 / decay) - 1;
  const interval = (s / factor) * (Math.pow(dr, 1 / decay) - 1);
  return f32(Math.min(Math.max(interval, 0), S_MAX));
}

export function makeAlgorithm(weights: readonly number[]): FSRS6Algorithm {
  // enableShortTerm = true: fsrs-rs always uses the short-term stability formula
  // when days_elapsed == 0 (model_v6.rs `next_state_scalar`).
  return new FSRS6Algorithm([...weights], true, FSRS6_MODEL_BOUNDS);
}

/**
 * Equivalent of `fsrs.next_states(memory, desired_retention, days_elapsed)` in
 * fsrs-rs. `memory = null` means a new card.
 */
export function computeNextStates(
  memory: MemoryState | null,
  elapsedDays: number,
  desiredRetention: number,
  weights: readonly number[] = DEFAULT_WEIGHTS,
): NextStates {
  const algo = makeAlgorithm(weights);
  const item = (rating: 1 | 2 | 3 | 4): ItemState => {
    const next = algo.next_state(memory, elapsedDays, rating);
    if (!Number.isFinite(next.stability) || !Number.isFinite(next.difficulty)) {
      throw new Error(`FSRS produced an invalid memory state: ${JSON.stringify(next)}`);
    }
    const mem = { stability: next.stability, difficulty: next.difficulty };
    return { memory: mem, interval: next_interval_raw(mem.stability, desiredRetention, weights) };
  };
  return { again: item(1), hard: item(2), good: item(3), easy: item(4) };
}
