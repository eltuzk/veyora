# diff-test

Differential test against `fsrs-rs` (SPEC, "Testing strategy", layer 4). Run it by hand
whenever `packages/scheduler/src/fsrs/` or the `ts-fsrs` version changes; CI does not run it.

## Which binding

- `fsrs` on PyPI is **py-fsrs**, a separate pure-Python reimplementation. Not used here.
- The Rust binding is **`fsrs-rs-python`** (pinned to 0.9.3 in `requirements.txt`). Its
  wheel bundles `fsrs` crate **6.6.2**, the same version Anki pins in `../anki-ref/Cargo.toml`.
  It exposes `FSRS.next_states(memory | None, desired_retention, days_elapsed)`, the same call
  Anki makes, so the test compares one review at a time.

## Run

Needs Python 3.9–3.14 (there is no macOS arm64 wheel for 3.15 yet) and `pnpm install` done
at the repo root (the TS side runs with `be/node_modules/.bin/tsx`).

```bash
cd tools/diff-test
uv venv --python 3.13 .venv          # or: python3.13 -m venv .venv
uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python -I diff_test.py     # 10,000 sequences, seed 1; exit code 0 = PASS
```

Options: `--n`, `--max-len` (default 30), `--seed`, `--tol` (default 1e-4), `--dr`
(default 0.9), `--stepwise`, `--dump FILE` (write the failing steps as JSON).

## What it does

1. `diff_test.py` builds review sequences (`[rating, days_elapsed]`): 4 fixed edge cases
   (S driven down to S_MIN, up to S_MAX, gaps far beyond S, every same-day rating), then
   N random ones. Ratings are uniform 1–4; gaps are 15% same-day, 55% around the
   interval fsrs-rs just scheduled (×0.2–3), 30% log-uniform up to 10 years.
2. It replays each sequence through fsrs-rs from a new card, with FSRS-6 default
   parameters (identical to `FSRS6_DEFAULT_WEIGHTS` in ts-fsrs, up to f32 rounding).
3. `ts_states.ts` replays the same sequences through `computeNextStates`. Each side keeps
   its own state (chained), so drift accumulates as it would in use. `--stepwise` instead
   starts every TS step from fsrs-rs's previous state, to see the error of one review.
4. S and D are compared after every review. The interval is printed for information.

## Tolerance

A step passes when `|ts - rs| <= 1e-4 * max(1, |rs|)`: absolute 1e-4 for values up to 1,
relative 1e-4 above. The plain absolute count is printed too.

A purely absolute 1e-4 cannot hold for S: fsrs-rs computes in f32, which near S = 36500 has
a spacing of about 0.004. Checked against an f64 evaluation of the FSRS-6 formulas, the TS
side is within ~1e-7 relative (ts-fsrs rounds to 8 decimals), while fsrs-rs is off by up to
~4e-6 relative per review. The gap comes mostly from `exp(w10 * (1 - R)) - 1` with R close
to 1, where f32 loses digits.

## Results (2026-11-18, ts-fsrs 6.0.0, fsrs-rs-python 0.9.3)

| Run | Reviews | S max abs / rel | D max abs / rel | Seqs over abs 1e-4 | Seqs over criterion |
| --- | --- | --- | --- | --- | --- |
| seed 1 | 155,351 | 7.4e-2 / 2.6e-5 | 1.6e-5 / 5.2e-6 | 4,085 | 0 |
| seed 2 | 155,077 | 3.9e-2 / 1.1e-5 | 8.3e-6 / 3.0e-6 | 4,099 | 0 |
| seed 3 | 153,414 | 5.2e-2 / 9.5e-6 | 1.2e-5 / 3.9e-6 | 4,064 | 0 |
| seed 4, max-len 100 | 496,468 | 1.5e-1 / 1.8e-5 | 2.1e-5 / 6.3e-6 | 6,561 | 0 |
| seed 1, stepwise | 155,288 | 3.1e-2 / 2.6e-5 | 1.3e-6 / 2.6e-7 | 2,876 | 0 |

(Seeds 2–4 and the stepwise run predate the 4 fixed edge cases.) D never goes over absolute
1e-4. All S over absolute 1e-4 have S ≥ 27. The largest relative S gap (2.6e-5) is at
S ≈ 0.0057, where the absolute gap is 1.5e-7 (ts-fsrs's 8-decimal rounding).

S_MIN: fsrs-rs 6.6.2 `next_states` clamps S at 0.001, the same as ts-fsrs, so the
0.0001 S_MIN of fsrs-rs's simulator does not show up here (edge case 0 checks it).
