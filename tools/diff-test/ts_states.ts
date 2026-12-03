// Layer-4 differential test, TypeScript side (docs/SPEC.md, "Testing strategy").
// Reads review sequences as JSON on stdin and prints, for every review, the memory
// state that `computeNextStates` (packages/scheduler) produces when the sequence is
// replayed from a new card. Each side chains its OWN state, so drift accumulates
// the same way it would in production.
//
// `starts` (optional, one per sequence) replaces the new-card start with a given
// [stability, difficulty]; diff_test.py uses it for --stepwise.
//
// stdin:  { "desiredRetention": 0.9, "sequences": [[[rating, deltaDays], ...], ...],
//           "starts"?: [[stability, difficulty] | null, ...] }
// stdout: { "results": [[[stability, difficulty, interval], ...], ...] }
import { readFileSync } from "node:fs";
import { computeNextStates, type MemoryState } from "../../packages/scheduler/src/fsrs/next_states.ts";

type Review = [rating: 1 | 2 | 3 | 4, deltaDays: number];
interface Input {
  desiredRetention: number;
  sequences: Review[][];
  starts?: ([number, number] | null)[];
}

const KEYS = { 1: "again", 2: "hard", 3: "good", 4: "easy" } as const;

const input = JSON.parse(readFileSync(0, "utf8")) as Input;
const results = input.sequences.map((seq, i) => {
  const start = input.starts?.[i];
  let memory: MemoryState | null = start ? { stability: start[0], difficulty: start[1] } : null;
  return seq.map(([rating, delta]) => {
    const next = computeNextStates(memory, delta, input.desiredRetention)[KEYS[rating]];
    memory = next.memory;
    return [next.memory.stability, next.memory.difficulty, next.interval];
  });
});
process.stdout.write(JSON.stringify({ results }));
