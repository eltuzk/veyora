import { describe, expect, it } from "vitest";
import { dateToDayIndex, dayIndex, dayIndexToDate, dayStart, nextDayAt } from "../src/day.js";
import { DEFAULT_SCHED_CONFIG as cfg } from "../src/types.js";

// Asia/Ho_Chi_Minh is UTC+7, rollover 04:00 → a day starts at 21:00 UTC the day before.
describe("dayIndex", () => {
  it("01:00 local still counts as the previous day", () => {
    const at0100 = new Date("2026-11-18T01:00:00+07:00");
    const at0500 = new Date("2026-11-18T05:00:00+07:00");
    expect(dayIndex(at0500, cfg) - dayIndex(at0100, cfg)).toBe(1);
    expect(dayIndexToDate(dayIndex(at0100, cfg))).toBe("2026-11-17");
    expect(dayIndexToDate(dayIndex(at0500, cfg))).toBe("2026-11-18");
  });

  it("boundary is exactly 04:00 local", () => {
    const before = new Date("2026-11-18T03:59:59.999+07:00");
    const at = new Date("2026-11-18T04:00:00+07:00");
    expect(dayIndex(at, cfg) - dayIndex(before, cfg)).toBe(1);
    expect(dayStart(dayIndex(at, cfg), cfg)).toEqual(at);
    expect(nextDayAt(before, cfg)).toEqual(at);
  });

  it("date strings round-trip", () => {
    expect(dateToDayIndex(dayIndexToDate(20_000))).toBe(20_000);
  });

  it("works for a DST timezone", () => {
    const ny = { rollover_hour: 4, timezone: "America/New_York" };
    // 2026-03-08 is the US spring-forward day.
    const day = dayIndex(new Date("2026-03-08T12:00:00-04:00"), ny);
    expect(dayStart(day, ny)).toEqual(new Date("2026-03-08T04:00:00-04:00"));
    expect(dayStart(day - 1, ny)).toEqual(new Date("2026-03-07T04:00:00-05:00"));
  });
});
