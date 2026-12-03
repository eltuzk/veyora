import { beforeEach, expect, it } from "vitest";
import type { SettingsDto } from "shared";
import { harness, type Harness } from "./harness.js";

let h: Harness;
beforeEach(async () => {
  h = await harness();
  await h.login();
});

it("defaults match docs/SPEC.md", async () => {
  const { body } = await h.json<SettingsDto>("GET", "/settings");
  expect(body).toEqual({
    desired_retention: 0.9,
    learn_steps_min: [1, 10],
    relearn_steps_min: [10],
    new_per_day: 20,
    reviews_per_day: 200,
    max_interval: 36_500,
    leech_threshold: 8,
    fsrs_weights: null,
    rollover_hour: 4,
    timezone: "Asia/Ho_Chi_Minh",
    tts_voice: null,
    enabled_templates: ["basic", "synonym", "word_family", "typing", "dictation"],
    notify_times: ["20:00", "22:00"],
    password_set: true,
  });
});

it("PATCH changes only the given fields", async () => {
  const { status, body } = await h.json<SettingsDto>("PATCH", "/settings", {
    new_per_day: 5,
    learn_steps_min: [1, 5, 15],
    enabled_templates: ["basic", "typing"],
  });
  expect(status).toBe(200);
  expect(body.new_per_day).toBe(5);
  expect(body.learn_steps_min).toEqual([1, 5, 15]);
  expect(body.enabled_templates).toEqual(["basic", "typing"]);
  expect(body.reviews_per_day).toBe(200);
});

it.each([
  [{ timezone: "Mars/Olympus" }],
  [{ desired_retention: 1.2 }],
  [{ fsrs_weights: [1, 2, 3] }],
  [{ enabled_templates: ["basic", "basic"] }],
  [{ enabled_templates: ["cloze"] }],
  [{ notify_times: ["8pm"] }],
  [{ password_hash: "x" }],
])("PATCH rejects %j", async (patch) => {
  expect((await h.req("PATCH", "/settings", patch)).status).toBe(400);
});
