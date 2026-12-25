import { afterEach, describe, expect, it, vi } from "vitest";
import dayjs from "dayjs";
import type { Event } from "../types";
import {
  REVIEW_EVENT_LIMIT,
  binCameras,
  binWindow,
  browserUses24Hour,
  clockTime,
  countActiveFilters,
  dayBounds,
  eventMarkers,
  eventEnd,
  filterEvents,
  formatDayKey,
  formatDuration,
  formatTimestamp,
  fractionOf,
  groupEventsByHour,
  hourMinute,
  hourRangeEnd,
  hourTicks,
  labelColor,
  last24hBounds,
  markerAt,
  motionCamerasBetween,
  motionSegmentAt,
  motionSlots,
  nearestEventAt,
  nextMotionTime,
  normalizeSelection,
  overlapsSelection,
  parseReviewConfig,
  percent,
  playbackHash,
  playbackHashForEvent,
  previewClipUrl,
  prevMotionTime,
  queryString,
  quickDays,
  resolveTimeConfig,
  reviewStateFromHash,
  reviewStateToHash,
  timeAtFraction,
} from "./review";

const FROM = 1_700_000_000; // a fixed local day start is not needed for pure timeline math
const BEFORE = FROM + 86400;

function makeEvent(overrides: Partial<Event> & { id: string }): Event {
  return {
    camera: "cam0",
    label: "person",
    sub_label: null,
    start_time: FROM + 3600,
    end_time: FROM + 3660,
    score: 0.7,
    top_score: 0.9,
    stationary: false,
    box: [0, 0, 10, 10],
    zones: [],
    entered_zones: [],
    has_clip: true,
    has_snapshot: true,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("review helpers", () => {
  it("builds day bounds and query strings", () => {
    const [from, before] = dayBounds("2026-12-22");
    expect(from).toBe(dayjs("2026-12-22").startOf("day").unix());
    expect(before - from).toBe(86400);
    expect(queryString({ cameras: "cam0", labels: "", zones: undefined, after: 10, before: 20 })).toBe(
      "cameras=cam0&after=10&before=20",
    );
    expect(last24hBounds(1_000_000)).toEqual([1_000_000 - 86400, 1_000_000]);
    expect(REVIEW_EVENT_LIMIT).toBe(500);
  });

  it("lists seven quick days with weekday labels across month and year ends", () => {
    const days = quickDays("2026-01-02");
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.key)).toEqual([
      "2026-01-02",
      "2026-01-01",
      "2025-12-31",
      "2025-12-30",
      "2025-12-29",
      "2025-12-28",
      "2025-12-27",
    ]);
    expect(days.map((d) => d.label)).toEqual(["Today", "Yesterday", "Wed 31", "Tue 30", "Mon 29", "Sun 28", "Sat 27"]);
    // A month boundary keeps counting back into the previous month.
    const month = quickDays("2026-03-02");
    expect(month[2]).toEqual({ key: "2026-02-28", label: "Sat 28" });
    expect(month[6].key).toBe("2026-02-24");
  });

  it("builds the hover preview clip: half a second around the event, at most 8 seconds", () => {
    const base = { camera: "cam0", start_time: 100 };
    expect(previewClipUrl({ ...base, end_time: 103 })).toBe("/api/cam0/start/99.500/end/103.500/clip.mp4");
    expect(previewClipUrl({ ...base, end_time: 200 })).toBe("/api/cam0/start/99.500/end/107.500/clip.mp4");
    expect(previewClipUrl({ ...base, end_time: null })).toBe("/api/cam0/start/99.500/end/107.500/clip.mp4");
    expect(previewClipUrl({ camera: "front yard/door", start_time: 10, end_time: 12 })).toBe(
      "/api/front%20yard%2Fdoor/start/9.500/end/12.500/clip.mp4",
    );
  });

  it("computes day bounds in a configured timezone, including clock change days", () => {
    // New York is UTC-5 on 2026-03-08 and changes to UTC-4 at 02:00: a 23h day.
    const [springFrom, springBefore] = dayBounds("2026-03-08", "America/New_York");
    expect(springFrom).toBe(Date.UTC(2026, 2, 8, 5, 0, 0) / 1000);
    expect(springBefore).toBe(Date.UTC(2026, 2, 9, 4, 0, 0) / 1000);
    expect(springBefore - springFrom).toBe(23 * 3600);

    // New York falls back to UTC-5 on 2026-11-01: a 25h day.
    const [fallFrom, fallBefore] = dayBounds("2026-11-01", "America/New_York");
    expect(fallFrom).toBe(Date.UTC(2026, 10, 1, 4, 0, 0) / 1000);
    expect(fallBefore).toBe(Date.UTC(2026, 10, 2, 5, 0, 0) / 1000);
    expect(fallBefore - fallFrom).toBe(25 * 3600);

    // An invalid timezone falls back to the browser day.
    expect(dayBounds("2026-12-22", "Not/AZone")[0]).toBe(dayjs("2026-12-22").startOf("day").unix());
  });

  it("returns one hour tick per real hour, also on 23 and 25 hour days", () => {
    const start = dayjs("2026-12-22").startOf("day").unix();
    const ticks = hourTicks(start, start + 86400);
    expect(ticks).toHaveLength(24);
    expect(ticks[0].label).toBe("00:00");
    expect(ticks[23].label).toBe("23:00");
    expect(ticks[5].time - ticks[4].time).toBe(3600);

    const [springFrom, springBefore] = dayBounds("2026-03-08", "America/New_York");
    const springTicks = hourTicks(springFrom, springBefore, { timezone: "America/New_York", hour12: false });
    expect(springTicks).toHaveLength(23);
    expect(springTicks.map((t) => t.label)).not.toContain("02:00");

    const [fallFrom, fallBefore] = dayBounds("2026-11-01", "America/New_York");
    const fallTicks = hourTicks(fallFrom, fallBefore, { timezone: "America/New_York", hour12: false });
    expect(fallTicks).toHaveLength(25);
    expect(fallTicks.filter((t) => t.label === "01:00")).toHaveLength(2);
    expect(fallTicks[1].time - fallTicks[0].time).toBe(3600);
    expect(fallTicks[2].time - fallTicks[1].time).toBe(3600);
    // Each repeated 01:00 hour lasts one real hour, ending on the next boundary.
    expect(hourRangeEnd(fallTicks[1].time, { timezone: "America/New_York", hour12: false })).toBe(fallTicks[2].time);
    expect(hourRangeEnd(fallTicks[2].time, { timezone: "America/New_York", hour12: false })).toBe(fallTicks[3].time);

    const utcStart = Date.UTC(2026, 11, 22) / 1000;
    const twelveHour = hourTicks(utcStart, utcStart + 86400, { timezone: "UTC", hour12: true });
    expect(twelveHour[0].label).toBe("12:00 AM");
    expect(twelveHour[13].label).toBe("1:00 PM");
  });

  it("formats times with the configured timezone and 12/24 hour clock", () => {
    const instant = Date.UTC(2026, 11, 22, 8, 45, 7) / 1000;
    const utc24 = { timezone: "UTC", hour12: false };
    const utc12 = { timezone: "UTC", hour12: true };
    expect(hourMinute(instant, utc24)).toBe("08:45");
    expect(clockTime(instant, utc24)).toBe("08:45:07");
    expect(hourMinute(instant, utc12)).toBe("8:45 AM");
    expect(clockTime(instant, utc12)).toBe("8:45:07 AM");
    expect(hourMinute(instant, { timezone: "America/New_York", hour12: true })).toBe("3:45 AM");
    expect(formatTimestamp(instant, utc12)).toBe("Dec 22, 2026, 8:45:07 AM");
    expect(formatTimestamp(instant, utc24)).toBe("Dec 22, 2026, 08:45:07");
    // Midnight and noon do not become 0 or 24 on a 12-hour clock.
    const midnight = Date.UTC(2026, 11, 22, 0, 0, 0) / 1000;
    const noon = Date.UTC(2026, 11, 22, 12, 0, 0) / 1000;
    expect(hourMinute(midnight, utc12)).toBe("12:00 AM");
    expect(hourMinute(noon, utc12)).toBe("12:00 PM");
    expect(hourMinute(midnight, utc24)).toBe("00:00");
    expect(formatDayKey(Date.UTC(2026, 11, 22, 2, 0, 0) / 1000, "America/New_York")).toBe("2026-12-21");
  });

  it("resolves the time config from /api/config ui settings with browser fallbacks", () => {
    expect(resolveTimeConfig({ time_format: "24hour", timezone: "UTC" })).toEqual({ timezone: "UTC", hour12: false });
    expect(resolveTimeConfig({ time_format: "12hour", timezone: "UTC" })).toEqual({ timezone: "UTC", hour12: true });
    const browser = resolveTimeConfig({ time_format: "browser" });
    expect(browser.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(browser.hour12).toBe(!browserUses24Hour());
    // Invalid zone falls back to the browser timezone.
    expect(resolveTimeConfig({ timezone: "Bad/Zone" }).timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);

    // A live-like config (time_format browser, UTC instant 08:45) renders
    // 8:45 AM in a 12-hour browser locale and 08:45 in a 24-hour one.
    const liveLike = resolveTimeConfig({ time_format: "browser", timezone: "UTC" });
    const instant = Date.UTC(2026, 11, 22, 8, 45) / 1000;
    expect(hourMinute(instant, liveLike)).toBe(liveLike.hour12 ? "8:45 AM" : "08:45");
  });

  it("places motion bins into 5 minute slots of the day", () => {
    const bins = [
      { start_time: FROM + 600, motion: 40, camera: "cam0,cam1" },
      { start_time: FROM + 1200, motion: 80, camera: "cam1" },
      { start_time: FROM - 120, motion: 20, camera: "cam0" },
      { start_time: BEFORE + 300, motion: 50, camera: "cam0" },
    ];
    const slots = motionSlots(bins, FROM, BEFORE, 300);
    expect(slots).toHaveLength(288);
    // A bin that starts just before the day is kept in the first slot.
    expect(slots[0]).toEqual({ at: FROM, motion: 20, cameras: ["cam0"] });
    expect(slots[2]).toEqual({ at: FROM + 600, motion: 40, cameras: ["cam0", "cam1"] });
    expect(slots[4]).toEqual({ at: FROM + 1200, motion: 80, cameras: ["cam1"] });
    expect(slots[3]).toEqual({ at: FROM + 900, motion: 0, cameras: [] });
    // Bins past the end of the day are dropped.
    expect(slots.every((s) => s.at < BEFORE)).toBe(true);
  });

  it("converts between time and timeline fractions", () => {
    expect(fractionOf(FROM, FROM, BEFORE)).toBe(0);
    expect(fractionOf(FROM + 43200, FROM, BEFORE)).toBe(0.5);
    expect(fractionOf(BEFORE + 1000, FROM, BEFORE)).toBe(1);
    expect(fractionOf(FROM - 1000, FROM, BEFORE)).toBe(0);
    expect(timeAtFraction(0.25, FROM, BEFORE)).toBe(FROM + 21600);
    expect(timeAtFraction(-1, FROM, BEFORE)).toBe(FROM);
    expect(timeAtFraction(2, FROM, BEFORE)).toBe(BEFORE);
  });

  it("normalizes drag selections and bin windows", () => {
    const reversed = normalizeSelection(FROM + 7200, FROM + 3600, FROM, BEFORE);
    expect(reversed).toEqual({ start: FROM + 3600, end: FROM + 7200, source: "drag" });

    // Clamped to the day and widened to the minimum span.
    const short = normalizeSelection(FROM - 50, FROM + 10, FROM, BEFORE);
    expect(short.start).toBe(FROM);
    expect(short.end).toBe(FROM + 60);
    const nearEnd = normalizeSelection(BEFORE + 500, BEFORE - 10, FROM, BEFORE);
    expect(nearEnd.end).toBe(BEFORE);
    expect(nearEnd.start).toBe(BEFORE - 60);

    // Bins align to the epoch grid the motion API uses, like the day view
    // does when the window starts on a bin boundary (FROM is not one here).
    const epochStart = Math.floor((FROM + 370) / 300) * 300;
    expect(binWindow(FROM + 370, FROM, BEFORE)).toEqual({
      start: Math.max(FROM, epochStart),
      end: epochStart + 300,
      source: "bin",
    });
    const firstGrid = Math.floor((FROM + 10) / 300) * 300;
    expect(binWindow(FROM + 10, FROM, BEFORE)).toEqual({ start: FROM, end: firstGrid + 300, source: "bin" });
    const last = binWindow(BEFORE - 1, FROM, BEFORE);
    expect(last.end).toBe(BEFORE);
    expect(last.start).toBeLessThan(BEFORE);

    // A rolling window starting at :31 keeps the real bin boundaries.
    const rollingFrom = Date.UTC(2026, 11, 21, 15, 30, 31) / 1000;
    const rollingBefore = rollingFrom + 86400;
    const binStart = Date.UTC(2026, 11, 22, 15, 25, 0) / 1000;
    expect(binWindow(binStart + 30, rollingFrom, rollingBefore)).toEqual({
      start: binStart,
      end: binStart + 300,
      source: "bin",
    });
    expect(binWindow(rollingFrom, rollingFrom, rollingBefore)).toEqual({
      start: rollingFrom,
      end: Date.UTC(2026, 11, 21, 15, 35, 0) / 1000,
      source: "bin",
    });
  });

  it("checks whether events overlap a time selection", () => {
    const sel = { start: FROM + 3600, end: FROM + 4200, source: "drag" as const };
    const overlapping = makeEvent({ id: "a", start_time: FROM + 4000, end_time: FROM + 4500 });
    const beforeSel = makeEvent({ id: "b", start_time: FROM + 1000, end_time: FROM + 3599 });
    const startingAtEnd = makeEvent({ id: "c", start_time: FROM + 4200, end_time: FROM + 4300 });
    const ongoing = makeEvent({ id: "d", start_time: FROM + 4100, end_time: null });
    const ongoingLater = makeEvent({ id: "e", start_time: FROM + 5000, end_time: null });
    const zeroLength = makeEvent({ id: "f", start_time: FROM + 3600, end_time: FROM + 3600 });
    const enclosing = makeEvent({ id: "g", start_time: FROM + 3000, end_time: FROM + 5000 });

    expect(overlapsSelection(overlapping, sel)).toBe(true);
    expect(overlapsSelection(beforeSel, sel)).toBe(false);
    expect(overlapsSelection(startingAtEnd, sel)).toBe(false);
    expect(overlapsSelection(ongoing, sel)).toBe(true);
    expect(overlapsSelection(ongoingLater, sel)).toBe(false);
    expect(overlapsSelection(zeroLength, sel)).toBe(true);
    expect(overlapsSelection(enclosing, sel)).toBe(true);
    expect(eventEnd(ongoing)).toBe(Infinity);
    expect(eventEnd(zeroLength)).toBe(FROM + 3601);
  });

  it("filters events by camera, label, zone and search text, matching entered or current zones", () => {
    const events = [
      makeEvent({ id: "1", camera: "front", label: "person", entered_zones: ["porch"] }),
      makeEvent({ id: "2", camera: "garage", label: "car", zones: ["drive"], sub_label: "sedan" }),
      makeEvent({ id: "3", camera: "front", label: "motion", stationary: true }),
    ];
    expect(filterEvents(events, { cameras: ["front"], labels: [], zones: [], query: "" }).map((e) => e.id)).toEqual(["1", "3"]);
    expect(filterEvents(events, { cameras: [], labels: ["car"], zones: [], query: "" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["porch"], query: "" }).map((e) => e.id)).toEqual(["1"]);
    // Zones match either the zones entered or the zones the event is in, as
    // the zone filter list shows both; a zones-only event matches too.
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["drive"], query: "" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["porch", "drive"], query: "" }).map((e) => e.id)).toEqual(["1", "2"]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["yard"], query: "" })).toEqual([]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: [], query: "SEDAN" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: [], query: "front bird" })).toEqual([]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: [], query: "front stationary" }).map((e) => e.id)).toEqual(["3"]);
    expect(
      filterEvents(events, { cameras: ["front"], labels: ["person"], zones: ["porch"], query: "porch" }).map((e) => e.id),
    ).toEqual(["1"]);
  });

  it("counts active filter categories", () => {
    expect(countActiveFilters({ cameras: [], labels: [], zones: [], query: "" })).toBe(0);
    expect(countActiveFilters({ cameras: [], labels: [], zones: [], query: "  " })).toBe(0);
    expect(countActiveFilters({ cameras: ["cam0", "cam1"], labels: ["person"], zones: ["porch"], query: "front" })).toBe(4);
    expect(countActiveFilters({ cameras: [], labels: [], zones: ["porch"], query: "" })).toBe(1);
  });

  it("groups events by local hour, newest first", () => {
    const base = dayjs().startOf("day").unix();
    const events = [
      makeEvent({ id: "early", start_time: base + 3 * 3600 + 10 }),
      makeEvent({ id: "late", start_time: base + 5 * 3600 + 100 }),
      makeEvent({ id: "early2", start_time: base + 3 * 3600 + 200 }),
    ];
    const groups = groupEventsByHour(events);
    expect(groups.map((g) => g.hour)).toEqual([base + 5 * 3600, base + 3 * 3600]);
    expect(groups[1].events.map((e) => e.id)).toEqual(["early2", "early"]);

    // Grouping follows the configured timezone, not the browser one.
    const instant = Date.UTC(2026, 11, 22, 2, 15, 0) / 1000;
    const utcGroups = groupEventsByHour([makeEvent({ id: "utc", start_time: instant })], { timezone: "UTC", hour12: false });
    expect(utcGroups[0].hour).toBe(Date.UTC(2026, 11, 22, 2, 0, 0) / 1000);
    const nyGroups = groupEventsByHour([makeEvent({ id: "ny", start_time: instant })], { timezone: "America/New_York", hour12: false });
    expect(nyGroups[0].hour).toBe(Date.UTC(2026, 11, 22, 2, 0, 0) / 1000);
    expect(hourMinute(nyGroups[0].hour, { timezone: "America/New_York", hour12: false })).toBe("21:00");
    const istGroups = groupEventsByHour([makeEvent({ id: "ist", start_time: instant })], { timezone: "Asia/Kolkata", hour12: false });
    expect(istGroups[0].hour).toBe(Date.UTC(2026, 11, 22, 1, 30, 0) / 1000);
  });

  it("parses /api/config into time, zones, labels, camera groups and order", () => {
    const parsed = parseReviewConfig({
      ui: { timezone: "UTC", time_format: "12hour" },
      zones: { gate: {} },
      camera_groups: { front: { cameras: ["cam0", "cam1"] }, empty: { cameras: [] } },
      cameras: {
        cam1: {
          zones: { drive: {} },
          objects: { track: ["car", "person"] },
          review: { alerts: { required_zones: ["street"] }, detections: { required_zones: [] } },
          ui: { order: 2 },
        },
        cam0: {
          zones: { porch: {} },
          objects: { track: ["person", "dog"] },
          ui: { order: 1 },
        },
      },
    });
    expect(parsed.time).toEqual({ timezone: "UTC", hour12: true });
    expect(parsed.zones).toEqual(["drive", "gate", "porch", "street"]);
    expect(parsed.labels).toEqual(["car", "dog", "person"]);
    expect(parsed.cameraGroups).toEqual([{ name: "front", cameras: ["cam0", "cam1"] }]);
    expect(parsed.cameraOrder).toEqual(["cam0", "cam1"]);
    // Missing config falls back quietly.
    const empty = parseReviewConfig(undefined);
    expect(empty.zones).toEqual([]);
    expect(empty.labels).toEqual([]);
    expect(empty.cameraGroups).toEqual([]);
    expect(parseReviewConfig({ zones: ["a", "b"], cameras: null, camera_groups: null }).zones).toEqual(["a", "b"]);
  });

  it("round-trips share and deep-link URL state", () => {
    const parsed = reviewStateFromHash(
      "#/review?range=day&day=2026-12-21&cameras=cam0,cam1&labels=person&zones=porch&q=car&group=yard&event=ev-1&mode=motion",
    );
    expect(parsed).toEqual({
      mode: "day",
      day: "2026-12-21",
      cameras: ["cam0", "cam1"],
      labels: ["person"],
      zones: ["porch"],
      query: "car",
      group: "yard",
      event: "ev-1",
      pageMode: "motion",
    });
    expect(reviewStateToHash(parsed)).toBe(
      "#/review?range=day&day=2026-12-21&cameras=cam0,cam1&labels=person&zones=porch&q=car&group=yard&event=ev-1&mode=motion",
    );
    // Bare /review is the default rolling Last 24 Hours events view.
    const defaults = reviewStateFromHash("#/review");
    expect(defaults.mode).toBe("last24h");
    expect(defaults.day).toBe(dayjs().format("YYYY-MM-DD"));
    expect(defaults.pageMode).toBe("events");
    expect(reviewStateToHash(defaults)).toBe("#/review");
    // A range=day link without a day takes today in the configured timezone.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T19:00:00Z")); // Dec 23 00:30 in Asia/Kolkata
    expect(reviewStateFromHash("#/review?range=day", "UTC").day).toBe("2026-12-22");
    expect(reviewStateFromHash("#/review?range=day", "America/Los_Angeles").day).toBe("2026-12-22");
    expect(reviewStateFromHash("#/review?range=day").day).toBe("2026-12-23");
    vi.useRealTimers();
    // A day parameter alone selects that day; id is accepted as an event alias
    // and single-value camera/label/zone synonyms are accepted too.
    const dayOnly = reviewStateFromHash("#/review?day=2026-12-20");
    expect(dayOnly.mode).toBe("day");
    expect(dayOnly.day).toBe("2026-12-20");
    const alias = reviewStateFromHash("#/review?id=ev-9&camera=cam0&label=person&zone=porch");
    expect(alias.event).toBe("ev-9");
    expect(alias.cameras).toEqual(["cam0"]);
    expect(alias.labels).toEqual(["person"]);
    expect(alias.zones).toEqual(["porch"]);
    // range=last24h wins over a stale day parameter.
    expect(reviewStateFromHash("#/review?range=last24h&day=2026-12-20").mode).toBe("last24h");
    expect(reviewStateFromHash("#/review?day=not-a-day").mode).toBe("last24h");
  });

  it("builds playback deep links for events and motion", () => {
    const config = { timezone: "UTC", hour12: false };
    const event = makeEvent({ id: "e", camera: "front", start_time: 1_700_000_000 });
    expect(playbackHashForEvent(event, config)).toBe(
      "#/playback?camera=front&day=2023-11-14&at=1699999996",
    );
    expect(playbackHash("yard", 1_700_000_000, config)).toBe("#/playback?camera=yard&day=2023-11-14&at=1700000000");
  });

  it("places event markers in lanes and finds them near a time", () => {
    const events = [
      makeEvent({ id: "a", start_time: FROM + 3600, end_time: FROM + 3660 }),
      makeEvent({ id: "b", start_time: FROM + 3630, end_time: FROM + 3690 }),
      makeEvent({ id: "c", start_time: FROM + 3700, end_time: FROM + 3700 }),
      makeEvent({ id: "out", start_time: FROM - 1000, end_time: FROM - 500 }),
      makeEvent({ id: "after", start_time: BEFORE + 100 }),
    ];
    const markers = eventMarkers(events, FROM, BEFORE, 2);
    expect(markers.map((m) => m.event.id)).toEqual(["a", "b", "c"]);
    expect(markers[0].lane).toBe(0);
    expect(markers[1].lane).toBe(1);
    // A zero length event still gets the minimum visible width.
    const c = markers[2];
    expect(c.endFrac).toBeGreaterThan(c.startFrac);
    expect(c.endFrac - c.startFrac).toBeCloseTo(120 / 86400, 6);
    expect(markers[0].startFrac).toBeCloseTo(3600 / 86400, 6);

    expect(markerAt(markers, FROM + 3605, 30)?.event.id).toBe("a");
    expect(markerAt(markers, FROM + 3620, 30)?.event.id).toBe("b");
    expect(markerAt(markers, FROM + 3740, 30)?.event.id).toBe("c");
    expect(markerAt(markers, FROM + 5000, 30)).toBeUndefined();
  });

  it("finds the nearest event to a time within tolerance", () => {
    const events = [
      makeEvent({ id: "a", start_time: FROM + 3600 }),
      makeEvent({ id: "b", start_time: FROM + 3900 }),
    ];
    expect(nearestEventAt(events, FROM + 3690, 300)?.id).toBe("a");
    expect(nearestEventAt(events, FROM + 3810, 300)?.id).toBe("b");
    expect(nearestEventAt(events, FROM + 1000, 300)).toBeUndefined();
    expect(nearestEventAt(events, FROM + 3300, 300)?.id).toBe("a");
  });

  it("computes motion review segments, cameras and next/previous motion", () => {
    const bins = [
      { start_time: FROM + 3600, motion: 60, camera: "cam0" },
      { start_time: FROM + 3615, motion: 20, camera: "cam1" },
      { start_time: FROM + 3900, motion: 90, camera: "cam1" },
      { start_time: FROM + 4000, motion: 0, camera: "cam0" },
    ];
    expect(motionSegmentAt(FROM + 3605, FROM, BEFORE)).toEqual({ start: FROM + 3600, end: FROM + 3630 });
    expect(motionSegmentAt(FROM + 3599, FROM, BEFORE)).toEqual({ start: FROM + 3570, end: FROM + 3600 });
    expect(motionSegmentAt(BEFORE + 50, FROM, BEFORE)).toEqual({ start: BEFORE - 30, end: BEFORE });
    expect(binCameras({ start_time: FROM, motion: 1, camera: "cam0, cam2" })).toEqual(["cam0", "cam2"]);
    expect([...motionCamerasBetween(bins, FROM + 3600, FROM + 3630)].sort()).toEqual(["cam0", "cam1"]);
    expect([...motionCamerasBetween(bins, FROM + 3615, FROM + 3645)]).toEqual(["cam1"]);
    expect([...motionCamerasBetween(bins, FROM + 3630, FROM + 3660)]).toEqual([]);
    expect([...motionCamerasBetween(bins, FROM + 5000, FROM + 5030)]).toEqual([]);
    expect(nextMotionTime(bins, FROM + 3600, BEFORE)).toBe(FROM + 3615);
    expect(nextMotionTime(bins, FROM + 3600, BEFORE, ["cam1"])).toBe(FROM + 3615);
    expect(nextMotionTime(bins, FROM + 3630, BEFORE, ["cam1"])).toBe(FROM + 3900);
    expect(nextMotionTime(bins, FROM + 3900, BEFORE)).toBeUndefined();
    expect(prevMotionTime(bins, FROM + 3900, FROM)).toBe(FROM + 3615);
    expect(prevMotionTime(bins, FROM + 3615, FROM, ["cam0"])).toBe(FROM + 3600);
    expect(prevMotionTime(bins, FROM + 3600, FROM)).toBeUndefined();
  });

  it("formats labels, times and durations", () => {
    expect(labelColor("person")).toBe("#1677ff");
    expect(labelColor("unknown", "#123456")).toBe("#123456");
    const t = dayjs("2026-12-22T09:05:07").unix();
    expect(hourMinute(t)).toBe("09:05");
    expect(clockTime(t)).toBe("09:05:07");
    expect(percent(0.926)).toBe("93%");
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(125)).toBe("2m 5s");
    expect(formatDuration(3720)).toBe("1h 2m");
  });
});
