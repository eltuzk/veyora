"""Layer-4 differential test (docs/SPEC.md, "Testing strategy").

Generates random review sequences, replays each through fsrs-rs (via the
`fsrs-rs-python` binding, which bundles fsrs-rs 6.6.2, the version Anki uses)
and through `computeNextStates` in packages/scheduler (via ts_states.ts run
with tsx), then compares stability and difficulty after every review.

Usage: see README.md.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import subprocess
import sys
from pathlib import Path

from fsrs_rs_python import DEFAULT_PARAMETERS, FSRS, MemoryState

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TSX = ROOT / "be" / "node_modules" / ".bin" / "tsx"

KEYS = {1: "again", 2: "hard", 3: "good", 4: "easy"}

# Fixed edge cases, run before the random ones (their indexes are 0..len-1).
EDGE_CASES = [
    [[1, 0]] * 40 + [[3, 1]],  # same-day Again until S hits S_MIN, then recover
    [[4, 0]] + [[4, 3650]] * 10,  # Easy with huge gaps until S hits S_MAX
    [[3, 0]] + [[3, 36500]] * 3 + [[1, 36500]],  # gaps far beyond S
    [[2, 0], [2, 0], [2, 0], [3, 0], [4, 0], [1, 1]],  # short-term formula, every rating
]


def round_days(interval: float) -> int:
    """Whole days as Anki rounds them: f32::round (half away from zero), at least 1."""
    return max(1, math.floor(interval + 0.5))


def replay_rs(fsrs: FSRS, seq, dr: float):
    state: MemoryState | None = None
    out = []
    for rating, delta in seq:
        item = getattr(fsrs.next_states(state, dr, delta), KEYS[rating])
        state = item.memory
        out.append([state.stability, state.difficulty, item.interval])
    return out


def gen_sequences(rng: random.Random, fsrs: FSRS, n: int, max_len: int, dr: float):
    """Random (rating, delta_days) sequences plus fsrs-rs results for each step.

    Deltas are mostly "around the scheduled interval" (what real use looks like),
    with some same-day reviews (short-term formula) and some arbitrary long gaps.
    """
    sequences = [list(map(list, seq)) for seq in EDGE_CASES]
    expected = [replay_rs(fsrs, seq, dr) for seq in sequences]
    for _ in range(n):
        length = rng.randint(1, max_len)
        state: MemoryState | None = None
        last_ivl = 0.0
        seq, exp = [], []
        for i in range(length):
            if i == 0:
                delta = 0
            else:
                r = rng.random()
                if r < 0.15:
                    delta = 0
                elif r < 0.70:
                    delta = max(1, round(last_ivl * rng.uniform(0.2, 3.0)))
                else:
                    delta = round(math.exp(rng.uniform(0, math.log(3650))))
            rating = rng.randint(1, 4)
            item = getattr(fsrs.next_states(state, dr, delta), KEYS[rating])
            state = item.memory
            last_ivl = item.interval
            seq.append([rating, delta])
            exp.append([state.stability, state.difficulty, item.interval])
        sequences.append(seq)
        expected.append(exp)
    return sequences, expected


def run_ts(sequences, dr: float, starts=None):
    body = {"desiredRetention": dr, "sequences": sequences}
    if starts is not None:
        body["starts"] = starts
    payload = json.dumps(body)
    proc = subprocess.run(
        [str(TSX), str(HERE / "ts_states.ts")],
        input=payload,
        capture_output=True,
        text=True,
        cwd=ROOT,
        check=False,
    )
    if proc.returncode != 0:
        sys.exit(f"ts_states.ts failed:\n{proc.stderr}")
    return json.loads(proc.stdout)["results"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--n", type=int, default=10_000, help="number of sequences (default 10000)")
    ap.add_argument("--max-len", type=int, default=30, help="max reviews per sequence (default 30)")
    ap.add_argument("--seed", type=int, default=1, help="RNG seed (default 1)")
    ap.add_argument("--tol", type=float, default=1e-4, help="tolerance (default 1e-4)")
    ap.add_argument("--dr", type=float, default=0.9, help="desired retention (default 0.9)")
    ap.add_argument("--stepwise", action="store_true",
                    help="feed fsrs-rs's previous state into each TS step (no accumulated drift)")
    ap.add_argument("--dump", type=Path, help="write the mismatching steps to this JSON file")
    args = ap.parse_args()

    fsrs = FSRS(list(DEFAULT_PARAMETERS))
    rng = random.Random(args.seed)
    sequences, expected = gen_sequences(rng, fsrs, args.n, args.max_len, args.dr)
    if args.stepwise:
        # Each step on its own, starting from fsrs-rs's previous state: measures the
        # error of one review instead of the error accumulated along the chain.
        flat = [[r] for seq in sequences for r in seq]
        starts = [None if k == 0 else exp[k - 1][:2] for exp in expected for k in range(len(exp))]
        out = iter(run_ts(flat, args.dr, starts))
        actual = [[next(out)[0] for _ in seq] for seq in sequences]
    else:
        actual = run_ts(sequences, args.dr)

    # Pass criterion for S, D and the raw interval: |diff| <= tol * max(1, |value|),
    # i.e. absolute up to 1 and relative above. A purely absolute 1e-4 cannot hold for
    # large S: fsrs-rs works in f32, whose spacing is already ~0.004 at S = 36500
    # (see README.md). Rounded intervals may differ by at most 1 day.
    tol = args.tol
    steps = 0
    rounded_diff_steps = 0
    max_abs = {"S": 0.0, "D": 0.0, "interval": 0.0}
    max_rel = {"S": 0.0, "D": 0.0, "interval": 0.0}
    worst = {"S": None, "D": None}
    bad_seqs: set[int] = set()
    bad_seqs_abs: set[int] = set()
    mismatches = []

    for si, (seq, exp, act) in enumerate(zip(sequences, expected, actual, strict=True)):
        for k, (e, a) in enumerate(zip(exp, act, strict=True)):
            steps += 1
            for name, idx in (("S", 0), ("D", 1), ("interval", 2)):
                diff = abs(e[idx] - a[idx])
                rel = diff / max(abs(e[idx]), 1e-12)
                max_rel[name] = max(max_rel[name], rel)
                if diff > max_abs[name]:
                    max_abs[name] = diff
                    if name in worst:
                        worst[name] = {"seq": si, "step": k, "rs": e[idx], "ts": a[idx]}
                if diff > tol and name != "interval":
                    bad_seqs_abs.add(si)
                if diff > tol * max(1.0, abs(e[idx])):
                    bad_seqs.add(si)
                    mismatches.append(
                        {"seq": si, "step": k, "field": name, "rs": e[idx], "ts": a[idx],
                         "diff": diff, "rel": rel, "reviews": seq[: k + 1]}
                    )
            # The interval the user sees, in whole days. Once the raw intervals pass the
            # check above, a 1-day difference can only come from the two values falling
            # on either side of a .5 boundary; anything more is a failure.
            day_diff = abs(round_days(e[2]) - round_days(a[2]))
            if day_diff:
                rounded_diff_steps += 1
            if day_diff > 1:
                bad_seqs.add(si)
                mismatches.append(
                    {"seq": si, "step": k, "field": "interval_days", "rs": e[2], "ts": a[2],
                     "diff": day_diff, "rel": None, "reviews": seq[: k + 1]}
                )

    mode = "stepwise" if args.stepwise else "chained"
    print(f"fsrs-rs-python vs computeNextStates ({mode}): {len(sequences)} sequences, "
          f"{steps} reviews, seed={args.seed}, desired_retention={args.dr}")
    for name in ("S", "D"):
        print(f"  {name}: max |diff| = {max_abs[name]:.3e}  max rel = {max_rel[name]:.3e}  worst = {worst[name]}")
    print(f"  interval: max |diff| = {max_abs['interval']:.3e}  max rel = {max_rel['interval']:.3e}")
    print(f"  steps whose rounded interval differs by 1 day (.5 boundary, allowed): {rounded_diff_steps}")
    print(f"  sequences with S/D |diff| > {tol:g} (absolute only, info): {len(bad_seqs_abs)}")
    print(f"  sequences failing (tol {tol:g} * max(1, |value|), or rounded interval > 1 day apart): "
          f"{len(bad_seqs)}")
    if args.dump:
        args.dump.write_text(json.dumps(mismatches, indent=1))
        print(f"  {len(mismatches)} mismatching steps written to {args.dump}")
    print("PASS" if not bad_seqs else "FAIL")
    return 1 if bad_seqs else 0


if __name__ == "__main__":
    sys.exit(main())
