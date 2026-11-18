// Deterministic fuzz randomness (docs/SPEC.md, "Fuzz").
// Anki: seed = card_id + reps, factor = StdRng::seed_from_u64(seed).random_range(0.0..1.0)
// (rslib/src/scheduler/answering/mod.rs `get_fuzz_seed`, `get_fuzz_factor`).
// Here: seed = FNV-1a(card uuid, reps), PRNG = mulberry32. Values differ from Anki,
// but the same card at the same reps always gets the same fuzz.

export function get_fuzz_seed(card_id: string, reps: number): number {
  let h = 0x811c9dc5;
  const input = `${card_id}:${reps}`;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** First output of mulberry32 seeded with `seed`, as a float in [0, 1) exactly representable in f32. */
function first_unit(seed: number): number {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const u32 = (t ^ (t >>> 14)) >>> 0;
  return (u32 >>> 8) / 16_777_216;
}

/** Return a fuzz factor from the range `0.0..1.0`, using the provided seed. */
export function get_fuzz_factor(seed: number | null): number | null {
  return seed === null ? null : first_unit(seed);
}

/** Equivalent of `StdRng::seed_from_u64(seed).random_range(low..high)` for integers. */
export function random_range(seed: number, low: number, high_exclusive: number): number {
  return low + Math.floor(first_unit(seed) * (high_exclusive - low));
}
