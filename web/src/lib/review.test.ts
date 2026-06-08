import { describe, expect, it } from "vitest";
import dayjs from "dayjs";
import type { Event } from "../types";
import {
  binWindow,
  clockTime,
  countActiveFilters,
  dayBounds,
  eventMarkers,
  eventEnd,
  filterEvents,
  formatDuration,
  fractionOf,
  groupEventsByHour,
  hourMinute,
  hourTicks,
  labelColor,
  markerAt,
  motionSlots,
  nearestEventAt,
  normalizeSelection,
  overlapsSelection,
  percent,
  queryString,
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

describe("review helpers", () => {
  it("builds day bounds and query strings", () => {
    const [from, before] = dayBounds("2026-12-22");
    expect(from).toBe(dayjs("2026-12-22").startOf("day").unix());
    expect(before - from).toBe(86400);
    expect(queryString({ cameras: "cam0", labels: "", zones: undefined, after: 10, before: 20 })).toBe(
      "cameras=cam0&after=10&before=20",
    );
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

  it("creates an hour tick for every hour of the day", () => {
    const start = dayjs("2026-12-22").startOf("day").unix();
    const ticks = hourTicks(start, start + 86400);
    expect(ticks).toHaveLength(24);
    expect(ticks[0].label).toBe("00:00");
    expect(ticks[23].label).toBe("23:00");
    expect(ticks[5].time - ticks[4].time).toBe(3600);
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

    expect(binWindow(FROM + 370, FROM, BEFORE)).toEqual({ start: FROM + 300, end: FROM + 600, source: "bin" });
    expect(binWindow(FROM + 10, FROM, BEFORE)).toEqual({ start: FROM, end: FROM + 300, source: "bin" });
    const last = binWindow(BEFORE - 1, FROM, BEFORE);
    expect(last.end).toBe(BEFORE);
    expect(last.start).toBeLessThan(BEFORE);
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

  it("filters events by camera, label, zone and search text", () => {
    const events = [
      makeEvent({ id: "1", camera: "front", label: "person", entered_zones: ["porch"] }),
      makeEvent({ id: "2", camera: "garage", label: "car", zones: ["drive"], sub_label: "sedan" }),
      makeEvent({ id: "3", camera: "front", label: "motion", stationary: true }),
    ];
    expect(filterEvents(events, { cameras: ["front"], labels: [], zones: [], query: "" }).map((e) => e.id)).toEqual(["1", "3"]);
    expect(filterEvents(events, { cameras: [], labels: ["car"], zones: [], query: "" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["porch"], query: "" }).map((e) => e.id)).toEqual(["1"]);
    // Zones filter matches entered zones, as the events API does.
    expect(filterEvents(events, { cameras: [], labels: [], zones: ["drive"], query: "" })).toEqual([]);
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
