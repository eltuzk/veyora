import { describe, expect, it } from "vitest";
import { alignChars, checkAnswer, normalizeAnswer } from "../src/lib/answer.js";

describe("normalizeAnswer", () => {
  it("trims, lower-cases and NFC-normalizes", () => {
    expect(normalizeAnswer("  Abate \n")).toBe("abate");
    // "é" as e + combining acute (NFD) equals the precomposed é (NFC).
    expect(normalizeAnswer("café")).toBe("café");
  });
});

describe("checkAnswer", () => {
  it("exact match after normalization → correct, suggests Good", () => {
    const c = checkAnswer(" Mitigate", "mitigate");
    expect(c).toMatchObject({ verdict: "correct", distance: 0, suggested: 3 });
    expect(c.diff.every((p) => p.kind === "same")).toBe(true);
  });

  it("Levenshtein distance 1 → close, suggests Hard", () => {
    for (const typed of ["mitigat", "mittigate", "mitegate"]) {
      expect(checkAnswer(typed, "mitigate")).toMatchObject({ verdict: "close", distance: 1, suggested: 2 });
    }
  });

  it("anything further → wrong, suggests Again", () => {
    expect(checkAnswer("mitgat", "mitigate")).toMatchObject({ verdict: "wrong", distance: 2, suggested: 1 });
    expect(checkAnswer("", "abate")).toMatchObject({ verdict: "wrong", distance: 5, suggested: 1 });
  });

  it("does not collapse inner whitespace (spec: trim only)", () => {
    expect(checkAnswer("look  up", "look up").verdict).toBe("close");
  });
});

describe("alignChars", () => {
  it("marks changed, extra and missing characters", () => {
    expect(alignChars([..."abxd"], [..."abcd"])).toEqual([
      { kind: "same", typed: "a", expected: "a" },
      { kind: "same", typed: "b", expected: "b" },
      { kind: "changed", typed: "x", expected: "c" },
      { kind: "same", typed: "d", expected: "d" },
    ]);
    expect(alignChars([..."abbc"], [..."abc"]).filter((p) => p.kind !== "same")).toEqual([{ kind: "extra", typed: "b" }]);
    expect(alignChars([..."ac"], [..."abc"]).filter((p) => p.kind !== "same")).toEqual([{ kind: "missing", expected: "b" }]);
  });

  it("rebuilds both strings from the alignment", () => {
    const pairs: [string, string][] = [["recieve", "receive"], ["", "word"], ["word", ""], ["kitten", "sitting"]];
    for (const [t, e] of pairs) {
      const parts = alignChars([...t], [...e]);
      expect(parts.map((p) => ("typed" in p ? p.typed : "")).join("")).toBe(t);
      expect(parts.map((p) => ("expected" in p ? p.expected : "")).join("")).toBe(e);
    }
    expect(alignChars([..."kitten"], [..."sitting"]).filter((p) => p.kind !== "same")).toHaveLength(3);
  });
});
