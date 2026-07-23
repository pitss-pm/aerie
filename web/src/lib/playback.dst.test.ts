// DST tests run with the process in America/New_York so local clock changes
// are exercised. Vitest gives each test file its own worker.
import { describe, expect, it } from "vitest";
import {
  clockFromConfig,
  dayBounds,
  hourOf,
  hourRange,
  hourSpanLabels,
  hourSpans,
  pickerRange,
  timeOf,
} from "./playback";

declare const process: { env: Record<string, string | undefined> };
process.env.TZ = "America/New_York";

const utc = (s: string) => Math.floor(new Date(s).getTime() / 1000);

describe("DST days in America/New_York", () => {
  it("spring forward has 23 real hours and no 02:00 cell", () => {
    const day = "2026-03-08";
    const [from, before] = dayBounds(day);
    expect(from).toBe(utc("2026-03-08T05:00:00Z"));
    expect(before).toBe(utc("2026-03-09T04:00:00Z"));
    expect(before - from).toBe(23 * 3600);

    const spans = hourSpans(day);
    expect(spans.map((s) => s.hour)).toEqual([0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(spans).toHaveLength(23);
    // 01:00 EST to 03:00 EDT is one real hour.
    expect(spans[1].from).toBe(utc("2026-03-08T06:00:00Z"));
    expect(spans[1].to).toBe(utc("2026-03-08T07:00:00Z"));
    expect(spans[2].from).toBe(utc("2026-03-08T07:00:00Z"));
    expect(hourRange(day, 3)).toEqual({ from: utc("2026-03-08T07:00:00Z"), to: utc("2026-03-08T08:00:00Z") });
    expect(hourRange(day, 1)).toEqual({ from: utc("2026-03-08T06:00:00Z"), to: utc("2026-03-08T07:00:00Z") });

    const labels = hourSpanLabels(spans);
    expect(labels[1]).toEqual({ start: "01:00", end: "03:00" });
    expect(labels[2]).toEqual({ start: "03:00", end: "04:00" });
    expect(hourOf(spans[1].from)).toBe("01:00");
  });

  it("fall back has 25 real hours with a repeated 01:00 cell", () => {
    const day = "2026-11-01";
    const [from, before] = dayBounds(day);
    expect(from).toBe(utc("2026-11-01T04:00:00Z"));
    expect(before).toBe(utc("2026-11-02T05:00:00Z"));
    expect(before - from).toBe(25 * 3600);

    const spans = hourSpans(day);
    expect(spans).toHaveLength(25);
    expect(spans.map((s) => s.hour)).toEqual([0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(spans[1]).toMatchObject({ key: "01", from: utc("2026-11-01T05:00:00Z"), to: utc("2026-11-01T06:00:00Z") });
    expect(spans[2]).toMatchObject({ key: "01", from: utc("2026-11-01T06:00:00Z"), to: utc("2026-11-01T07:00:00Z") });
    expect(spans[3]).toMatchObject({ key: "02", from: utc("2026-11-01T07:00:00Z"), to: utc("2026-11-01T08:00:00Z") });
    // The first occurrence is the canonical hourRange.
    expect(hourRange(day, 1)).toEqual({ from: utc("2026-11-01T05:00:00Z"), to: utc("2026-11-01T06:00:00Z") });
    expect(hourSpanLabels(spans)[0]).toEqual({ start: "00:00", end: "01:00" });
    expect(hourSpanLabels(spans)[1]).toEqual({ start: "01:00", end: "02:00" });
    expect(hourSpanLabels(spans)[2]).toEqual({ start: "01:00", end: "02:00" });
    expect(hourSpanLabels(spans)[3]).toEqual({ start: "02:00", end: "03:00" });
  });

  it("uses the configured timezone instead of the browser one", () => {
    const clock = clockFromConfig({ time_format: "24hour", timezone: "UTC" });
    expect(timeOf(utc("2026-03-08T06:00:00Z"), clock)).toBe("06:00:00");
    expect(hourOf(utc("2026-03-08T06:00:00Z"), clock)).toBe("06:00");
    // In UTC that New York DST day is an ordinary 24 hour day.
    expect(dayBounds("2026-03-08", "UTC")).toEqual([utc("2026-03-08T00:00:00Z"), utc("2026-03-09T00:00:00Z")]);
    expect(hourSpans("2026-03-08", "UTC")).toHaveLength(24);
    // New York is still 23 hours when named explicitly.
    expect(hourSpans("2026-03-08", "America/New_York")).toHaveLength(23);
    expect(dayBounds("2026-03-08", "America/New_York")).toEqual([
      utc("2026-03-08T05:00:00Z"),
      utc("2026-03-09T04:00:00Z"),
    ]);
  });

  it("maps picker times through the real hour cells on clock-change days", () => {
    const spring = "2026-03-08";
    const [sFrom, sBefore] = dayBounds(spring);
    const sSpans = hourSpans(spring);
    // 03:00 on spring-forward day is 03:00 EDT (07:00 UTC), not three hours after midnight.
    expect(pickerRange(sFrom, sBefore, sSpans, { hour: 3, minute: 0, second: 0 }, { hour: 4, minute: 0, second: 0 })).toEqual({
      range: { from: utc("2026-03-08T07:00:00Z"), to: utc("2026-03-08T08:00:00Z") },
    });
    // The skipped 02:00 end falls back to the 03:00 cell, giving 01:00–03:00.
    expect(pickerRange(sFrom, sBefore, sSpans, { hour: 1, minute: 0, second: 0 }, { hour: 2, minute: 0, second: 0 })).toEqual({
      range: { from: utc("2026-03-08T06:00:00Z"), to: utc("2026-03-08T07:00:00Z") },
    });
    // Fall back: 01:00 picks the first occurrence (EDT).
    const fall = "2026-11-01";
    const [fFrom, fBefore] = dayBounds(fall);
    const fSpans = hourSpans(fall);
    expect(pickerRange(fFrom, fBefore, fSpans, { hour: 1, minute: 0, second: 0 }, { hour: 2, minute: 0, second: 0 })).toEqual({
      range: { from: utc("2026-11-01T05:00:00Z"), to: utc("2026-11-01T07:00:00Z") },
    });
  });

  it("formats 12 hour clocks with AM/PM", () => {
    const clock = clockFromConfig({ time_format: "12hour" });
    expect(clock.hour12).toBe(true);
    expect(timeOf(utc("2026-03-08T06:05:07Z"), clock)).toBe("01:05:07 AM");
    expect(timeOf(utc("2026-03-08T16:05:07Z"), clock)).toBe("12:05:07 PM");
    expect(hourOf(utc("2026-03-08T23:00:00Z"), clock)).toBe("07:00 PM");
  });
});
