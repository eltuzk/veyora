// Ported from Anki: rslib/src/scheduler/states/steps.rs @ 030265096e98b818a2eea5c7a393398094f9ee95
// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html
import { as_u32, f32, round, saturating_add, saturating_mul, saturating_sub } from "../rust.js";

export const DAY = 60 * 60 * 24;

function to_secs(v: number): number {
  return as_u32(f32(v * 60.0));
}

export class LearningSteps {
  /** The steps in minutes. */
  private readonly steps: readonly number[];

  private constructor(steps: readonly number[]) {
    this.steps = steps.map(f32);
  }

  /** Takes `steps` as minutes. */
  static new(steps: readonly number[]): LearningSteps {
    return new LearningSteps(steps);
  }

  /** Strip off 'learning today', and ensure index is in bounds. */
  private get_index(remaining: number): number {
    const total = this.steps.length;
    return Math.min(saturating_sub(total, remaining % 1000), saturating_sub(total, 1));
  }

  private secs_at_index(index: number): number | null {
    const v = this.steps[index];
    return v === undefined ? null : to_secs(v);
  }

  again_delay_secs_learn(): number | null {
    return this.secs_at_index(0);
  }

  hard_delay_secs(remaining: number): number | null {
    const idx = this.get_index(remaining);
    const current =
      this.secs_at_index(idx) ??
      // if current is invalid, try first step
      (this.steps[0] === undefined ? null : to_secs(this.steps[0]));
    if (current === null) return null;
    if (idx === 0) {
      return this.hard_delay_secs_for_first_step(current);
    } else {
      return current;
    }
  }

  /**
   * Special case the hard interval for the first step to avoid equality with
   * the again interval. Also ensure it's smaller than the good interval,
   * at least with reasonable settings.
   */
  private hard_delay_secs_for_first_step(again_secs: number): number {
    const next = this.secs_at_index(1);
    if (next !== null) {
      // average of first (again) and second (good) steps
      return maybe_round_in_days(Math.floor(saturating_add(again_secs, next) / 2));
    } else {
      // 50% more than the again secs, but at most one day more
      // otherwise, a learning step of 3 days and a graduating interval of 4 days e.g.
      // would lead to the hard interval being larger than the good interval
      const secs = Math.min(
        Math.floor(saturating_mul(again_secs, 3) / 2),
        saturating_add(again_secs, DAY),
      );
      return maybe_round_in_days(secs);
    }
  }

  good_delay_secs(remaining: number): number | null {
    const idx = this.get_index(remaining);
    return this.secs_at_index(idx + 1);
  }

  current_delay_secs(remaining: number): number {
    const idx = this.get_index(remaining);
    return this.secs_at_index(idx) ?? 0;
  }

  remaining_for_good(remaining: number): number {
    const idx = this.get_index(remaining);
    return saturating_sub(this.steps.length, idx + 1);
  }

  remaining_for_failed(): number {
    return this.steps.length;
  }

  is_empty(): boolean {
    return this.steps.length === 0;
  }
}

/**
 * If the given interval in seconds surpasses 1 day, rounds it to a whole
 * number of days. Ensures that the user gets the same results earlier and
 * later in the day. Returns seconds.
 */
export function maybe_round_in_days(secs: number): number {
  if (secs > DAY) {
    return saturating_mul(as_u32(round(f32(f32(secs) / f32(DAY)))), DAY);
  } else {
    return secs;
  }
}
