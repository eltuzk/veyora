// Day boundaries (docs/SPEC.md, "Queue và phiên học"). One function, used everywhere.
// "Today" starts at `rollover_hour` local time in `timezone`.
// Pure: only reads the instant passed in; Intl does the timezone math.
import type { SchedConfig } from "./types.js";

type DayConfig = Pick<SchedConfig, "rollover_hour" | "timezone">;

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds. */
function tzOffsetMs(ms: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(ms)) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Day number (days since 1970-01-01 in local time, shifted by rollover). */
export function dayIndex(now: Date, cfg: DayConfig): number {
  const ms = now.getTime();
  const local = ms + tzOffsetMs(ms, cfg.timezone);
  return Math.floor((local - cfg.rollover_hour * 3_600_000) / DAY_MS);
}

/** The instant day `day` begins (its rollover moment). */
export function dayStart(day: number, cfg: DayConfig): Date {
  const localTarget = day * DAY_MS + cfg.rollover_hour * 3_600_000;
  let guess = localTarget - tzOffsetMs(localTarget, cfg.timezone);
  guess = localTarget - tzOffsetMs(guess, cfg.timezone);
  return new Date(guess);
}

/** Anki `timing.next_day_at`: the start of tomorrow. */
export function nextDayAt(now: Date, cfg: DayConfig): Date {
  return dayStart(dayIndex(now, cfg) + 1, cfg);
}

/** `buried_until` is a SQL `date`; day N maps to the calendar date of N days after epoch. */
export function dayIndexToDate(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function dateToDayIndex(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / DAY_MS;
}
