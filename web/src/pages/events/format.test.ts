import { describe, expect, it } from "vitest";
import {
  REVIEW_PADDING,
  addDays,
  clipVodUrl,
  dateOf,
  dateTimeOf,
  dayBoundsFor,
  dayOf,
  dayRangeLabel,
  durationOf,
  durationText,
  lasted,
  percent,
  playbackLink,
  timeAgo,
  timeOf,
} from "./format";

describe("event format helpers", () => {
  it("formats scores as whole percentages", () => {
    expect(percent(0.92)).toBe("92%");
    expect(percent(0.004)).toBe("0%");
    expect(percent(1)).toBe("100%");
  });

  it("formats durations in the shortest round terms", () => {
    expect(lasted(0)).toBe("0s");
    expect(lasted(4.6)).toBe("5s");
    expect(lasted(65)).toBe("1m 5s");
    expect(lasted(3600)).toBe("1h 0m");
    expect(lasted(7325)).toBe("2h 2m");
  });

  it("gives a duration only for finished events", () => {
    expect(durationOf({ start_time: 100, end_time: 112 })).toBe(12);
    expect(durationOf({ start_time: 100, end_time: null })).toBeUndefined();
    expect(durationOf({ start_time: 100 })).toBeUndefined();
    expect(durationText({ start_time: 100, end_time: 165 })).toBe("1m 5s");
    expect(durationText({ start_time: 100, end_time: null })).toBe("ongoing");
    // Clock skew never shows a negative duration.
    expect(durationOf({ start_time: 100, end_time: 90 })).toBe(0);
  });

  it("formats local times and dates by default", () => {
    const t = 1_700_000_000;
    expect(timeOf(t)).toBe(new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    expect(dateOf(t)).toBe(
      new Date(t * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }),
    );
  });

  it("follows the configured time format, timezone and styles", () => {
    const t = 1_700_000_000; // 2023-11-14 22:13:20 UTC
    const utc24 = { time_format: "24hour", timezone: "UTC", time_style: "medium", date_style: "short" };
    expect(timeOf(t, utc24)).toContain("22:13:20");
    expect(timeOf(t, { ...utc24, timezone: "America/New_York" })).toContain("17:13:20");
    // A 12 hour clock shows AM/PM; the UTC afternoon is PM in New York.
    const ny12 = timeOf(t, { time_format: "12hour", timezone: "America/New_York", time_style: "medium" });
    expect(ny12).toMatch(/5:13:20/);
    expect(ny12).toMatch(/PM/i);
    // Short time style drops the seconds; long adds the zone name.
    expect(timeOf(t, { ...utc24, time_style: "short" })).toContain("22:13");
    expect(timeOf(t, { ...utc24, time_style: "short" })).not.toContain(":20");
    expect(timeOf(t, { ...utc24, time_style: "long" })).toMatch(/UTC/);
    // Date styles: short numeric, long month name.
    const shortDate = dateOf(t, utc24);
    expect(shortDate).toMatch(/11\/14\/2023|2023\/11\/14|14\/11\/2023/);
    const longDate = dateOf(t, { ...utc24, date_style: "long" });
    expect(longDate).toContain("November");
    expect(longDate).toContain("2023");
    // An invalid timezone falls back to the browser zone instead of throwing.
    expect(() => timeOf(t, { timezone: "Not/AZone" })).not.toThrow();
    expect(dateTimeOf(t, utc24)).toContain("22:13:20");
    // Browser format with no config matches the default helper.
    expect(timeOf(t, { time_format: "browser" })).toBe(timeOf(t));
  });

  it("describes relative ages", () => {
    const now = 1_700_000_000;
    expect(timeAgo(now - 10, now)).toBe("just now");
    expect(timeAgo(now - 300, now)).toBe("5m ago");
    expect(timeAgo(now - 7200, now)).toBe("2h ago");
    expect(timeAgo(now - 3 * 86400, now)).toBe("3d ago");
    expect(timeAgo(now - 10 * 86400, now)).toContain("2023");
    expect(timeAgo(now + 60, now)).toBe("just now");
  });

  it("computes calendar days and whole-day bounds in a timezone", () => {
    const t = 1_700_000_000; // 2023-11-14 22:13:20 UTC
    expect(dayOf(t, { timezone: "UTC" })).toBe("2023-11-14");
    expect(dayOf(t, { timezone: "Asia/Tokyo" })).toBe("2023-11-15");
    expect(addDays("2023-12-31", 1)).toBe("2024-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");

    const utcDay = dayBoundsFor("2023-11-14", { timezone: "UTC" });
    expect(utcDay).toEqual({ after: Date.UTC(2023, 10, 14) / 1000, before: Date.UTC(2023, 10, 15) / 1000 - 1 });
    const nyDay = dayBoundsFor("2023-11-14", { timezone: "America/New_York" });
    expect(nyDay.after).toBe(Date.UTC(2023, 10, 14, 5) / 1000); // EST is UTC-5
    expect(nyDay.before).toBe(Date.UTC(2023, 10, 15, 5) / 1000 - 1);
  });

  it("labels a day range versus a time range", () => {
    expect(dayRangeLabel({}, { timezone: "UTC" })).toBe("All time");
    const bounds = dayBoundsFor("2023-11-14", { timezone: "UTC" });
    expect(dayRangeLabel(bounds, { timezone: "UTC" })).toBe("2023-11-14");
    const two = { after: bounds.after, before: dayBoundsFor("2023-11-15", { timezone: "UTC" }).before };
    expect(dayRangeLabel(two, { timezone: "UTC" })).toBe("2023-11-14 – 2023-11-15");
    expect(dayRangeLabel({ after: bounds.after + 3600, before: bounds.before }, { timezone: "UTC" })).toMatch(/–/);
  });

  it("builds the VOD playlist and Playback jump links", () => {
    const event = { camera: "front yard", start_time: 1_700_000_100, end_time: 1_700_000_160 };
    expect(clipVodUrl(event)).toBe(
      `/vod/front%20yard/start/${(1_700_000_100 - REVIEW_PADDING).toFixed(3)}/end/${(1_700_000_160 + REVIEW_PADDING).toFixed(3)}/index.m3u8`,
    );
    // An ongoing event ends at now, still at least one second long.
    const ongoing = clipVodUrl({ camera: "front", start_time: 100, end_time: null }, 200);
    expect(ongoing).toBe(`/vod/front/start/96.000/end/204.000/index.m3u8`);
    expect(playbackLink({ camera: "front", start_time: 1_700_000_100 }, { timezone: "UTC" })).toBe(
      `#/playback?camera=front&day=2023-11-14&at=${1_700_000_100 - REVIEW_PADDING}`,
    );
  });

  it("keeps the Playback jump on the event's configured day just after midnight", () => {
    const ui = { timezone: "America/New_York", time_format: "24hour" as const };
    // 2023-11-15 05:00:02 UTC is 2023-11-15 00:00:02 in New York (EST).
    const dayStart = dayBoundsFor("2023-11-15", ui).after;
    const start = dayStart + 2;
    const link = playbackLink({ camera: "front", start_time: start }, ui);
    const params = new URLSearchParams(link.split("?")[1]);
    expect(params.get("day")).toBe("2023-11-15");
    // Padding is clamped to the day start so day and at agree.
    expect(params.get("at")).toBe(String(dayStart));
    expect(Number(params.get("at"))).toBeGreaterThanOrEqual(dayBoundsFor("2023-11-15", ui).after);
    // In UTC the same instant is the next calendar day (05:00:02), so the
    // configured zone is what keeps this consistent.
    expect(dayOf(start, { timezone: "UTC" })).toBe("2023-11-15");
    const tokyoLink = playbackLink({ camera: "front", start_time: dayBoundsFor("2023-11-15", { timezone: "Asia/Tokyo" }).after + 1 }, { timezone: "Asia/Tokyo" });
    const tokyoParams = new URLSearchParams(tokyoLink.split("?")[1]);
    expect(tokyoParams.get("day")).toBe("2023-11-15");
    expect(tokyoParams.get("at")).toBe(String(dayBoundsFor("2023-11-15", { timezone: "Asia/Tokyo" }).after));
  });
});
