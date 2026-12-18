import { describe, expect, it } from "vitest";
import type { SettingsDto } from "shared";
import { formatSteps, parseSteps, parseTimes, parseWeights, toForm, toPatch } from "../src/lib/settingsForm.js";

const SETTINGS: SettingsDto = {
  desired_retention: 0.9,
  learn_steps_min: [1, 10],
  relearn_steps_min: [10],
  new_per_day: 20,
  reviews_per_day: 200,
  max_interval: 36500,
  leech_threshold: 8,
  fsrs_weights: null,
  rollover_hour: 4,
  timezone: "Asia/Ho_Chi_Minh",
  tts_voice: null,
  enabled_templates: ["basic", "synonym", "word_family", "typing", "dictation"],
  notify_times: ["20:00"],
  password_set: true,
};

describe("steps", () => {
  it("parses Anki-style units and formats back", () => {
    expect(parseSteps("1m 10m")).toEqual([1, 10]);
    expect(parseSteps("30s, 1h 2d 5")).toEqual([0.5, 60, 2880, 5]);
    expect(parseSteps("")).toEqual([]);
    expect(parseSteps("10x")).toBeNull();
    expect(parseSteps("0m")).toBeNull();
    expect(formatSteps([0.5, 1, 10, 60, 90, 1440])).toBe("30s 1m 10m 1h 90m 1d");
  });
});

describe("times and weights", () => {
  it("normalizes notify times", () => {
    expect(parseTimes("20:00 7:30 20:00")).toEqual(["07:30", "20:00"]);
    expect(parseTimes("24:00")).toBeNull();
    expect(parseTimes("")).toEqual([]);
  });

  it("needs exactly 21 weights or none", () => {
    expect(parseWeights("  ")).toBeNull();
    expect(parseWeights("1 2 3")).toBeUndefined();
    expect(parseWeights(Array(21).fill("0.5").join(", "))).toHaveLength(21);
    expect(parseWeights([...Array(20).fill("1"), "x"].join(" "))).toBeUndefined();
  });
});

describe("toPatch", () => {
  it("round-trips the current settings", () => {
    const { password_set: _, ...rest } = SETTINGS;
    expect(toPatch(toForm(SETTINGS))).toEqual({ patch: rest });
  });

  it("reports each invalid field", () => {
    const f = { ...toForm(SETTINGS), new_per_day: "-1", desired_retention: "0.5", learn_steps: "x", enabled_templates: [] };
    const r = toPatch(f);
    expect("errors" in r && Object.keys(r.errors).sort()).toEqual([
      "desired_retention",
      "enabled_templates",
      "learn_steps",
      "new_per_day",
    ]);
  });
});
