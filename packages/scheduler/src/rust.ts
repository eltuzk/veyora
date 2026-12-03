// Helpers that reproduce the Rust semantics used by Anki's scheduler code, so the
// ported files can stay line-for-line comparable with the original.
//
// - Anki computes in `f32`. `f32()` rounds a JS double to the nearest f32; applying it
//   after each +, -, *, / gives exactly the f32 result of that operation.
//   (Example where it matters: Rust `(0.3f32 * 86_400.0) as u32` is 25920, plain JS
//   `Math.trunc(0.3 * 86400)` is 25919.)
// - `as u32` truncates toward zero and saturates; NaN becomes 0.
// - `f32::round` rounds half away from zero.
// - `clamp` panics when min > max, like Rust's `Ord::clamp` / `f32::clamp`.

export const f32 = Math.fround;

export const U32_MAX = 4_294_967_295;
export const F32_MAX = 3.4028234663852886e38;

export function as_u32(x: number): number {
  if (Number.isNaN(x)) return 0;
  const t = Math.trunc(x);
  if (t < 0) return 0;
  if (t > U32_MAX) return U32_MAX;
  return t;
}

export function as_i32(x: number): number {
  if (Number.isNaN(x)) return 0;
  const t = Math.trunc(x);
  return Math.min(Math.max(t, -2_147_483_648), 2_147_483_647);
}

/** `f32::round`: half away from zero. */
export function round(x: number): number {
  return f32(Math.sign(x) * Math.round(Math.abs(x)));
}

export function clamp(x: number, min: number, max: number): number {
  if (!(min <= max)) throw new Error(`assertion failed: min <= max (min=${min}, max=${max})`);
  return Math.min(Math.max(x, min), max);
}

export function saturating_sub(a: number, b: number): number {
  return Math.max(a - b, 0);
}

export function saturating_add(a: number, b: number): number {
  return Math.min(a + b, U32_MAX);
}

export function saturating_mul(a: number, b: number): number {
  return Math.min(a * b, U32_MAX);
}
