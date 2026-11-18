// SCHEDULER_VERSION is written into every review_logs row, which is append-only,
// so it must not drift from the Anki commit and ts-fsrs version actually in use.
import { describe, expect, it } from "vitest";
import ankiRef from "../../../docs/ANKI_REF.md?raw";
import pkg from "../package.json" with { type: "json" };
import { SCHEDULER_VERSION } from "../src/answering.js";

const commit = /Commit: `([0-9a-f]{40})`/.exec(ankiRef)?.[1];

describe("SCHEDULER_VERSION", () => {
  it("docs/ANKI_REF.md records a full commit hash", () => {
    expect(commit).toBeDefined();
  });

  it("names the Anki commit from docs/ANKI_REF.md", () => {
    expect(SCHEDULER_VERSION).toContain(`anki@${commit!.slice(0, 7)} `);
  });

  it("names the pinned ts-fsrs version", () => {
    expect(SCHEDULER_VERSION).toMatch(new RegExp(`ts-fsrs@${pkg.dependencies["ts-fsrs"].replaceAll(".", "\\.")}$`));
  });

  it("every ported file header cites the same Anki commit", () => {
    const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true });
    const cited = Object.entries(sources).flatMap(([path, text]) =>
      [...text.slice(0, 500).matchAll(/@ ([0-9a-f]{40})/g)].map((m) => ({ path, commit: m[1] })),
    );
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.filter((c) => c.commit !== commit)).toEqual([]);
  });
});
