// Typed-answer check (docs/SPEC.md, "Kiểu thẻ và luồng ôn" → "Check đáp án gõ").
import type { Rating } from "scheduler";

/** trim, lower case, Unicode NFC. */
export function normalizeAnswer(s: string): string {
  return s.trim().toLowerCase().normalize("NFC");
}

export type Verdict = "correct" | "close" | "wrong";

/** One step of the alignment between what was typed and the expected answer. */
export type DiffPart =
  | { kind: "same"; typed: string; expected: string }
  | { kind: "changed"; typed: string; expected: string }
  | { kind: "extra"; typed: string }
  | { kind: "missing"; expected: string };

export interface AnswerCheck {
  verdict: Verdict;
  /** Edit distance after normalization (in code points). */
  distance: number;
  /** Rating the app suggests; the user still presses it. */
  suggested: Rating;
  diff: DiffPart[];
}

const SUGGESTED: Record<Verdict, Rating> = { correct: 3, close: 2, wrong: 1 };

/** Levenshtein alignment of two code-point arrays, as a list of edit steps. */
export function alignChars(typed: readonly string[], expected: readonly string[]): DiffPart[] {
  const n = typed.length;
  const m = expected.length;
  // d[i][j] = distance between typed[0..i) and expected[0..j)
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = typed[i - 1] === expected[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
    }
  }
  const parts: DiffPart[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const here = d[i]![j]!;
    if (i > 0 && j > 0) {
      const same = typed[i - 1] === expected[j - 1];
      if (here === d[i - 1]![j - 1]! + (same ? 0 : 1)) {
        parts.push({ kind: same ? "same" : "changed", typed: typed[i - 1]!, expected: expected[j - 1]! });
        i--;
        j--;
        continue;
      }
    }
    if (i > 0 && here === d[i - 1]![j]! + 1) {
      parts.push({ kind: "extra", typed: typed[i - 1]! });
      i--;
    } else {
      parts.push({ kind: "missing", expected: expected[j - 1]! });
      j--;
    }
  }
  return parts.reverse();
}

export function checkAnswer(typed: string, expected: string): AnswerCheck {
  const diff = alignChars([...normalizeAnswer(typed)], [...normalizeAnswer(expected)]);
  const distance = diff.filter((p) => p.kind !== "same").length;
  const verdict: Verdict = distance === 0 ? "correct" : distance === 1 ? "close" : "wrong";
  return { verdict, distance, suggested: SUGGESTED[verdict], diff };
}
