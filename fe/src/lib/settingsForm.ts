// Text <-> value helpers for the Settings screen.
import { TEMPLATES } from "shared";
import type { SettingsDto, SettingsPatch, Template } from "shared";

const UNIT_MIN: Record<string, number> = { s: 1 / 60, m: 1, h: 60, d: 1440 };

/**
 * Learning steps as Anki writes them: space-separated, unit s/m/h/d
 * (no unit = minutes). "1m 10m" → [1, 10]; "" → []. null when invalid.
 */
export function parseSteps(text: string): number[] | null {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    const m = /^(\d+(?:\.\d+)?)([smhd]?)$/i.exec(p);
    if (!m) return null;
    const minutes = Number(m[1]) * UNIT_MIN[(m[2] || "m").toLowerCase()]!;
    if (!(minutes > 0)) return null;
    out.push(Math.round(minutes * 1000) / 1000);
  }
  return out;
}

/** [1, 10, 1440] → "1m 10m 1d" (largest whole unit). */
export function formatSteps(steps: readonly number[]): string {
  return steps
    .map((min) => {
      if (min >= 1440 && Number.isInteger(min / 1440)) return `${min / 1440}d`;
      if (min >= 60 && Number.isInteger(min / 60)) return `${min / 60}h`;
      if (min < 1 && Number.isInteger(min * 60)) return `${min * 60}s`;
      return `${min}m`;
    })
    .join(" ");
}

/** "20:00 7:30" → ["07:30", "20:00"] (sorted, unique). null when invalid. */
export function parseTimes(text: string): string[] | null {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const out = new Set<string>();
  for (const p of parts) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(p);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    out.add(`${m[1]!.padStart(2, "0")}:${m[2]}`);
  }
  return [...out].sort();
}

/** 21 FSRS-6 weights separated by commas/spaces; "" → null (defaults). undefined when invalid. */
export function parseWeights(text: string): number[] | null | undefined {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length !== 21) return undefined;
  const nums = parts.map(Number);
  return nums.every(Number.isFinite) ? nums : undefined;
}

export interface Form {
  new_per_day: string;
  reviews_per_day: string;
  desired_retention: string;
  max_interval: string;
  leech_threshold: string;
  learn_steps: string;
  relearn_steps: string;
  rollover_hour: string;
  timezone: string;
  enabled_templates: Template[];
  tts_voice: string;
  notify_times: string;
  fsrs_weights: string;
}

export function toForm(s: SettingsDto): Form {
  return {
    new_per_day: String(s.new_per_day),
    reviews_per_day: String(s.reviews_per_day),
    desired_retention: String(s.desired_retention),
    max_interval: String(s.max_interval),
    leech_threshold: String(s.leech_threshold),
    learn_steps: formatSteps(s.learn_steps_min),
    relearn_steps: formatSteps(s.relearn_steps_min),
    rollover_hour: String(s.rollover_hour),
    timezone: s.timezone,
    enabled_templates: [...s.enabled_templates],
    tts_voice: s.tts_voice ?? "",
    notify_times: s.notify_times.join(" "),
    fsrs_weights: s.fsrs_weights?.join(", ") ?? "",
  };
}

export type Errors = Partial<Record<keyof Form, string>>;

function int(text: string, min: number, max: number): number | undefined {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

/** The patch for a valid form, or the errors per field. */
export function toPatch(f: Form): { patch: SettingsPatch } | { errors: Errors } {
  const errors: Errors = {};
  const need = <T,>(key: keyof Form, v: T | undefined | null, msg: string): T => {
    if (v === undefined || v === null) errors[key] = msg;
    return v as T;
  };
  const retention = Number(f.desired_retention);
  const weights = parseWeights(f.fsrs_weights);
  if (weights === undefined) errors.fsrs_weights = "Cần đúng 21 số, hoặc để trống để dùng mặc định.";
  const patch: SettingsPatch = {
    new_per_day: need("new_per_day", int(f.new_per_day, 0, 9999), "0–9999"),
    reviews_per_day: need("reviews_per_day", int(f.reviews_per_day, 0, 9999), "0–9999"),
    desired_retention: need(
      "desired_retention",
      f.desired_retention.trim() !== "" && retention >= 0.7 && retention <= 0.99 ? retention : undefined,
      "0.70–0.99",
    ),
    max_interval: need("max_interval", int(f.max_interval, 1, 36_500), "1–36500 ngày"),
    leech_threshold: need("leech_threshold", int(f.leech_threshold, 1, 99), "1–99"),
    learn_steps_min: need("learn_steps", parseSteps(f.learn_steps), "vd 1m 10m (đơn vị s, m, h, d)"),
    relearn_steps_min: need("relearn_steps", parseSteps(f.relearn_steps), "vd 10m"),
    rollover_hour: need("rollover_hour", int(f.rollover_hour, 0, 23), "0–23"),
    timezone: f.timezone.trim(),
    enabled_templates: TEMPLATES.filter((t) => f.enabled_templates.includes(t)),
    tts_voice: f.tts_voice === "" ? null : f.tts_voice,
    notify_times: need("notify_times", parseTimes(f.notify_times), "vd 07:30 20:00"),
    fsrs_weights: weights ?? null,
  };
  if (patch.enabled_templates!.length === 0) errors.enabled_templates = "Bật ít nhất 1 loại thẻ.";
  return Object.keys(errors).length > 0 ? { errors } : { patch };
}
