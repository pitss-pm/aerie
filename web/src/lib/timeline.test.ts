import { describe, expect, it } from "vitest";
import dayjs from "dayjs";
import {
  MAX_ZOOM_INDEX,
  MIN_EVENT_SPAN,
  ZOOM_LEVELS,
  binRange,
  canPanEarlier,
  canPanLater,
  clampViewCenter,
  clockEndLabel,
  dayBounds,
  dayMotionSlots,
  durationLabel,
  eventDisplayEnd,
  eventOverlapsRange,
  eventSpans,
  fractionOf,
  motionSlotAtTime,
  nearestEventStart,
  normalizeRange,
  panCenter,
  rangeLabelText,
  recordingAtTime,
  recordingSpans,
  recordingStop,
  shortTimeLabel,
  spanAtTime,
  timeAtPosition,
  timeLabel,
  timelineTicks,
  timelineView,
  visibleMotionSlots,
  zoomAnchor,
  zoomSpan,
  type MotionBinLike,
  type RecordingLike,
  type TimelineEvent,
} from "./timeline";

const FROM = dayjs("2026-12-22 00:00:00").unix();
const BEFORE = dayjs("2026-12-23 00:00:00").unix();
const DAY = BEFORE - FROM;

function ev(id: string, start: number, end?: number | null, extra: Partial<TimelineEvent> = {}): TimelineEvent {
  return { id, camera: "cam0", label: "person", start_time: start, end_time: end, ...extra };
}

describe("timeline span geometry", () => {
  it("clamps event spans to the visible window and keeps a minimum duration", () => {
    const spans = eventSpans(
      [
        ev("early", FROM - 3600, FROM + 1800),
        ev("short", FROM + 3600, FROM + 3601),
        ev("late", BEFORE - 1800, BEFORE + 3600),
        ev("out-before", FROM - 7200, FROM - 10),
        ev("out-after", BEFORE + 10, BEFORE + 100),
        ev("zero", FROM + 4000, FROM + 4000),
      ],
      FROM,
      BEFORE,
      2,
      BEFORE + 100,
    );

    expect(spans.map((s) => s.event.id)).toEqual(["early", "short", "zero", "late"]);
    const early = spans.find((s) => s.event.id === "early")!;
    expect(early.start).toBe(FROM);
    expect(early.end).toBe(FROM + 1800);
    expect(early.clippedStart).toBe(true);
    expect(early.startFrac).toBe(0);
    expect(early.endFrac).toBeCloseTo(1800 / DAY, 8);

    const late = spans.find((s) => s.event.id === "late")!;
    expect(late.end).toBe(BEFORE);
    expect(late.endFrac).toBe(1);
    expect(late.clippedEnd).toBe(true);

    // A one-second event is widened to the minimum span and stays visible.
    const short = spans.find((s) => s.event.id === "short")!;
    expect(short.end - short.start).toBe(MIN_EVENT_SPAN);
    expect(short.endFrac).toBeGreaterThan(short.startFrac);

    // A zero length event overlaps its start instant and gets the minimum span.
    expect(eventOverlapsRange(ev("z", FROM + 4000, FROM + 4000), { start: FROM + 4000, end: FROM + 4010 })).toBe(true);
    expect(spans.find((s) => s.event.id === "zero")!.end - spans.find((s) => s.event.id === "zero")!.start).toBe(
      MIN_EVENT_SPAN,
    );
  });

  it("clips spans to a zoomed window", () => {
    const from = FROM + 6 * 3600;
    const before = FROM + 12 * 3600;
    const spans = eventSpans(
      [ev("a", FROM + 5 * 3600, FROM + 7 * 3600), ev("b", FROM + 10 * 3600, FROM + 11 * 3600), ev("c", FROM + 13 * 3600, FROM + 14 * 3600)],
      from,
      before,
      2,
      BEFORE,
    );
    expect(spans.map((s) => s.event.id)).toEqual(["a", "b"]);
    expect(spans[0].startFrac).toBe(0);
    expect(spans[0].endFrac).toBeCloseTo(1 / 6, 8);
    expect(spans[1].startFrac).toBeCloseTo(4 / 6, 8);
    expect(spans[1].endFrac).toBeCloseTo(5 / 6, 8);
  });

  it("draws ongoing events to the horizon or window end with distinct state", () => {
    const now = FROM + 9 * 3600;
    expect(eventDisplayEnd(ev("a", FROM + 8 * 3600, null), BEFORE, now)).toBe(now);
    expect(eventDisplayEnd(ev("b", FROM + 10 * 3600, null), BEFORE, now)).toBe(BEFORE);
    expect(eventDisplayEnd(ev("c", FROM - 3600, null), BEFORE, now)).toBe(now);
    expect(eventDisplayEnd(ev("d", FROM - 3600, null), BEFORE, BEFORE + 10)).toBe(BEFORE);
    const spans = eventSpans([ev("ongoing", FROM + 8 * 3600, null)], FROM, BEFORE, 2, now);
    expect(spans[0].ongoing).toBe(true);
    expect(spans[0].end).toBe(now);
    expect(eventOverlapsRange(ev("ongoing", FROM + 8 * 3600, null), { start: FROM + 12 * 3600, end: FROM + 13 * 3600 })).toBe(true);
    expect(eventOverlapsRange(ev("later", FROM + 12 * 3600, null), { start: FROM + 8 * 3600, end: FROM + 9 * 3600 })).toBe(false);
    expect(eventOverlapsRange(ev("ended", FROM + 8 * 3600, FROM + 8 * 3600 + 60), { start: FROM + 8 * 3600 + 60, end: FROM + 8 * 3600 + 120 })).toBe(false);
  });

  it("packs overlapping spans into separate lanes and wraps when needed", () => {
    const spans = eventSpans(
      [
        ev("a", FROM + 3600, FROM + 5400),
        ev("b", FROM + 4000, FROM + 5000),
        ev("c", FROM + 4100, FROM + 4200),
        ev("d", FROM + 5500, FROM + 6000),
      ],
      FROM,
      BEFORE,
      2,
      BEFORE,
    );
    expect(spans.map((s) => [s.event.id, s.lane])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 1],
      ["d", 0],
    ]);
  });

  it("finds the span and nearest event start at a time", () => {
    const spans = eventSpans(
      [
        ev("long", FROM + 3600, FROM + 7200),
        ev("short", FROM + 3600, FROM + 3660),
        ev("later", FROM + 9000, FROM + 9300),
      ],
      FROM,
      BEFORE,
      2,
      BEFORE,
    );
    expect(spanAtTime(spans, FROM + 3620)?.event.id).toBe("short");
    expect(spanAtTime(spans, FROM + 5000)?.event.id).toBe("long");
    expect(spanAtTime(spans, FROM + 8000)).toBeUndefined();
    expect(spanAtTime(spans, FROM + 8500, 600)?.event.id).toBe("later");
    expect(spanAtTime(spans, FROM + 8000, 900)?.event.id).toBe("long");
    expect(nearestEventStart(spans.map((s) => s.event), FROM + 9050, 100)?.id).toBe("later");
    expect(nearestEventStart(spans.map((s) => s.event), FROM + 9050, 40)).toBeUndefined();
  });

  it("handles empty windows", () => {
    expect(eventSpans([ev("a", FROM, BEFORE)], FROM, FROM, 2, BEFORE)).toEqual([]);
    expect(eventSpans([ev("a", BEFORE, BEFORE + 10)], FROM, BEFORE, 2, BEFORE)).toEqual([]);
  });
});

describe("timeline motion and recordings", () => {
  const bins: MotionBinLike[] = [
    { start_time: FROM - 120, motion: 20, camera: "cam0" },
    { start_time: FROM + 600, motion: 40, camera: "cam0,cam1" },
    { start_time: FROM + 900, motion: 80, camera: "cam1" },
    { start_time: FROM + 1200, motion: 30 },
    { start_time: BEFORE + 300, motion: 90, camera: "cam0" },
  ];

  it("aligns motion bins to the day and aggregates cameras", () => {
    const slots = dayMotionSlots(bins, FROM, BEFORE);
    expect(slots).toHaveLength(288);
    expect(slots[0]).toMatchObject({ motion: 20, cameras: ["cam0"] });
    expect(slots[2]).toMatchObject({ motion: 40, cameras: ["cam0", "cam1"] });
    expect(slots[3]).toMatchObject({ motion: 80, cameras: ["cam1"] });
    expect(slots[4]).toMatchObject({ motion: 30, cameras: [] });
    expect(slots[1].motion).toBe(0);
    expect(motionSlotAtTime(slots, FROM + 610)?.index).toBe(2);
    expect(motionSlotAtTime(slots, FROM - 10)).toBeUndefined();
    expect(motionSlotAtTime(slots, BEFORE + 10)).toBeUndefined();
  });

  it("clips visible motion slots at zoom levels", () => {
    const slots = dayMotionSlots(bins, FROM, BEFORE);
    const sixHour = timelineView(FROM, BEFORE, 1, FROM + 9 * 3600);
    const visible = visibleMotionSlots(slots, sixHour.from, sixHour.before);
    expect(visible).toHaveLength(72);
    expect(visible[0].index).toBe(Math.floor((sixHour.from - FROM) / 300));
    expect(visible[visible.length - 1].endFrac).toBe(1);
    const full = visibleMotionSlots(slots, FROM, BEFORE);
    expect(full).toHaveLength(288);
    expect(visibleMotionSlots(slots, FROM, FROM)).toEqual([]);
  });

  it("clamps recordings and finds recording coverage", () => {
    const recs: RecordingLike[] = [
      { id: "a", start_time: FROM - 600, end_time: FROM + 1800, duration: 1800, motion: 3 },
      { id: "b", start_time: FROM + 10 * 3600, duration: 600 },
      { id: "c", start_time: BEFORE - 100, end_time: BEFORE + 500, duration: 600 },
      { id: "gone", start_time: FROM - 5000, end_time: FROM - 4000, duration: 1000 },
    ];
    expect(recordingStop(recs[0])).toBe(FROM + 1800);
    expect(recordingStop(recs[1])).toBe(FROM + 10 * 3600 + 600);
    const spans = recordingSpans(recs, FROM, BEFORE);
    expect(spans.map((s) => s.recording.id)).toEqual(["a", "b", "c"]);
    expect(spans[0].start).toBe(FROM);
    expect(spans[2].end).toBe(BEFORE);
    expect(recordingAtTime(recs, FROM + 900)?.id).toBe("a");
    expect(recordingAtTime(recs, FROM + 5 * 3600)).toBeUndefined();
    expect(recordingAtTime(recs, FROM + 10 * 3600 + 600)?.id).toBe("b");
    // A time on the shared boundary of contiguous recordings belongs to the
    // recording starting there.
    const contiguous: RecordingLike[] = [
      { id: "x", start_time: FROM + 100, end_time: FROM + 200 },
      { id: "y", start_time: FROM + 200, end_time: FROM + 300 },
    ];
    expect(recordingAtTime(contiguous, FROM + 200)?.id).toBe("y");
    expect(recordingAtTime(contiguous, FROM + 199)?.id).toBe("x");
  });
});

describe("timeline zoom and pan math", () => {
  it("has three levels from the whole day to one hour", () => {
    expect(ZOOM_LEVELS.map((l) => l.label)).toEqual(["24h", "6h", "1h"]);
    expect(MAX_ZOOM_INDEX).toBe(2);
    expect(zoomSpan(FROM, BEFORE, 0)).toBe(DAY);
    expect(zoomSpan(FROM, BEFORE, 1)).toBe(6 * 3600);
    expect(zoomSpan(FROM, BEFORE, 2)).toBe(3600);
    // A short day never grows past its own span.
    expect(zoomSpan(FROM, FROM + 1800, 1)).toBe(1800);
    expect(zoomSpan(FROM, BEFORE, 99)).toBe(3600);
  });

  it("centers the view on the anchor and clamps it inside the day", () => {
    const noon = FROM + 12 * 3600;
    const six = timelineView(FROM, BEFORE, 1, noon);
    expect(six.from).toBe(FROM + 9 * 3600);
    expect(six.before).toBe(FROM + 15 * 3600);
    expect(six.span).toBe(6 * 3600);
    expect(six.center).toBe(noon);

    const one = timelineView(FROM, BEFORE, 2, noon);
    expect(one.from).toBe(noon - 1800);
    expect(one.before).toBe(noon + 1800);

    const atStart = timelineView(FROM, BEFORE, 1, FROM);
    expect(atStart.from).toBe(FROM);
    expect(atStart.before).toBe(FROM + 6 * 3600);
    const atEnd = timelineView(FROM, BEFORE, 1, BEFORE);
    expect(atEnd.before).toBe(BEFORE);
    expect(atEnd.from).toBe(BEFORE - 6 * 3600);

    const full = timelineView(FROM, BEFORE, 0, noon + 5000);
    expect(full.from).toBe(FROM);
    expect(full.before).toBe(BEFORE);
    expect(full.center).toBe(noon);
  });

  it("keeps the playhead as the zoom anchor when it is visible", () => {
    const noon = FROM + 12 * 3600;
    const six = timelineView(FROM, BEFORE, 1, noon);
    expect(zoomAnchor(six, noon - 3600)).toBe(noon - 3600);
    expect(zoomAnchor(six, FROM + 100)).toBe(noon);
    expect(zoomAnchor(six, null)).toBe(noon);
    expect(clampViewCenter(noon, FROM, BEFORE, 6 * 3600)).toBe(noon);
    expect(clampViewCenter(FROM - 1000, FROM, BEFORE, 6 * 3600)).toBe(FROM + 3 * 3600);
  });

  it("pans a zoomed window without leaving the day", () => {
    const noon = FROM + 12 * 3600;
    expect(panCenter(FROM, BEFORE, 1, noon, 3600)).toBe(noon + 3600);
    expect(panCenter(FROM, BEFORE, 1, noon, 999_999)).toBe(BEFORE - 3 * 3600);
    expect(panCenter(FROM, BEFORE, 1, noon, -999_999)).toBe(FROM + 3 * 3600);
    const six = timelineView(FROM, BEFORE, 1, FROM + 3 * 3600);
    expect(canPanEarlier(six, FROM)).toBe(false);
    expect(canPanLater(six, BEFORE)).toBe(true);
    const full = timelineView(FROM, BEFORE, 0, noon);
    expect(canPanEarlier(full, FROM)).toBe(false);
    expect(canPanLater(full, BEFORE)).toBe(false);
  });
});

describe("timeline ticks and labels", () => {
  it("labels the full day at the screen density and ends at 24:00", () => {
    const narrow = timelineTicks(FROM, BEFORE, { dayFrom: FROM, dayBefore: BEFORE, density: 6 });
    const labels = narrow.filter((t) => t.major && t.label).map((t) => t.label);
    expect(labels).toEqual(["00:00", "06:00", "12:00", "18:00", "24:00"]);
    expect(narrow.filter((t) => !t.major)).toHaveLength(20);
    const wide = timelineTicks(FROM, BEFORE, { dayFrom: FROM, dayBefore: BEFORE, density: 2 });
    expect(wide.filter((t) => t.major && t.label).map((t) => t.label)).toEqual([
      "00:00",
      "02:00",
      "04:00",
      "06:00",
      "08:00",
      "10:00",
      "12:00",
      "14:00",
      "16:00",
      "18:00",
      "20:00",
      "22:00",
      "24:00",
    ]);
  });

  it("shows hourly labels and half-hour ticks in a six hour window", () => {
    const from = FROM + 7 * 3600;
    const before = FROM + 13 * 3600;
    const ticks = timelineTicks(from, before, { dayFrom: FROM, dayBefore: BEFORE, density: 2 });
    expect(ticks.filter((t) => t.major).map((t) => t.label)).toEqual(["07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00"]);
    expect(ticks.filter((t) => !t.major)).toHaveLength(6);
    expect(ticks[0].frac).toBe(0);
    expect(ticks[ticks.length - 1].frac).toBe(1);
  });

  it("shows quarter hour labels and five minute ticks in a one hour window", () => {
    const from = FROM + 10 * 3600;
    const before = from + 3600;
    const ticks = timelineTicks(from, before, { dayFrom: FROM, dayBefore: BEFORE, density: 2 });
    expect(ticks.filter((t) => t.major).map((t) => t.label)).toEqual(["10:00", "10:15", "10:30", "10:45", "11:00"]);
    expect(ticks.filter((t) => !t.major)).toHaveLength(8);
    expect(ticks).toHaveLength(13);
  });

  it("labels midnight at the end of the day as 24:00 even when zoomed", () => {
    const ticks = timelineTicks(BEFORE - 3600, BEFORE, { dayFrom: FROM, dayBefore: BEFORE, density: 2 });
    expect(ticks.filter((t) => t.major).map((t) => t.label)).toEqual(["23:00", "23:15", "23:30", "23:45", "24:00"]);
    expect(timelineTicks(FROM, FROM, { dayFrom: FROM, dayBefore: BEFORE })).toEqual([]);
  });

  it("formats tick labels from each tick instant with an optional formatter", () => {
    const label = (time: number, minuteLabels: boolean, dayEnd: boolean) =>
      dayEnd ? "24:00" : minuteLabels ? `m${time - FROM}` : `h${(time - FROM) / 3600}`;
    const day = timelineTicks(FROM, BEFORE, { dayFrom: FROM, dayBefore: BEFORE, density: 6, label });
    expect(day.filter((t) => t.major).map((t) => t.label)).toEqual(["h0", "h6", "h12", "h18", "24:00"]);
    const hour = timelineTicks(FROM + 10 * 3600, FROM + 11 * 3600, {
      dayFrom: FROM,
      dayBefore: BEFORE,
      density: 2,
      label,
    });
    expect(hour.filter((t) => t.major).map((t) => t.label)).toEqual(["m36000", "m36900", "m37800", "m38700", "m39600"]);
    expect(hour.filter((t) => t.major).every((t) => t.label.startsWith("m"))).toBe(true);
  });

  it("formats times, ranges and durations", () => {
    const t = dayjs("2026-12-22 09:05:07").unix();
    expect(timeLabel(t)).toBe("09:05:07");
    expect(shortTimeLabel(t)).toBe("09:05");
    expect(rangeLabelText(t, t + 3720)).toBe("09:05:07 – 10:07:07");
    const late = dayjs("2026-12-22 23:50:00").unix();
    expect(rangeLabelText(late, late + 1800)).toBe("23:50:00 – 00:20:00 (+1d)");
    expect(durationLabel(45)).toBe("45s");
    expect(durationLabel(125)).toBe("2m 5s");
    expect(durationLabel(3720)).toBe("1h 2m");
    expect(durationLabel(-10)).toBe("0s");
  });

  it("puts Last 24 Hours ticks on real local hours and labels the actual window end", () => {
    const utc24 = { timezone: "UTC", hour12: false };
    const from = Date.UTC(2026, 11, 21, 15, 30, 31) / 1000;
    const before = from + 86400;
    const ticks = timelineTicks(from, before, { dayFrom: from, dayBefore: before, density: 2, timeConfig: utc24 });
    const labelled = ticks.filter((t) => t.major && t.label);
    expect(labelled.map((t) => t.label)).toEqual([
      "16:00",
      "18:00",
      "20:00",
      "22:00",
      "00:00",
      "02:00",
      "04:00",
      "06:00",
      "08:00",
      "10:00",
      "12:00",
      "14:00",
      "15:30",
    ]);
    expect(labelled.some((t) => t.label === "24:00")).toBe(false);
    for (const tick of labelled.slice(0, -1)) {
      expect(tick.time % 3600).toBe(0);
      expect(new Date(tick.time * 1000).toISOString().slice(11, 16)).toBe(tick.label);
      expect(tick.time).toBeGreaterThanOrEqual(from);
      expect(tick.time).toBeLessThan(before);
    }
    const end = labelled[labelled.length - 1];
    expect(end.time).toBe(before);
    expect(end.frac).toBe(1);
    // No mark sits at the arithmetic :30:31 offset of the rolling start.
    expect(ticks.some((t) => t.time === from + 3600)).toBe(false);
  });

  it("labels day ticks in the configured timezone and 12/24 hour clock", () => {
    const utc24 = { timezone: "UTC", hour12: false };
    const utc12 = { timezone: "UTC", hour12: true };
    const from = Date.UTC(2026, 11, 22, 0, 0, 0) / 1000;
    const before = from + 86400;
    const day = timelineTicks(from, before, { dayFrom: from, dayBefore: before, density: 2, timeConfig: utc24 });
    expect(day.filter((t) => t.major && t.label).map((t) => t.label)).toEqual([
      "00:00",
      "02:00",
      "04:00",
      "06:00",
      "08:00",
      "10:00",
      "12:00",
      "14:00",
      "16:00",
      "18:00",
      "20:00",
      "22:00",
      "24:00",
    ]);
    for (const tick of day) expect(tick.time % 3600).toBe(0);
    const twelve = timelineTicks(from, before, { dayFrom: from, dayBefore: before, density: 6, timeConfig: utc12 });
    const labels12 = twelve.filter((t) => t.major && t.label).map((t) => t.label);
    expect(labels12).toEqual(["12:00 AM", "6:00 AM", "12:00 PM", "6:00 PM", "12:00 AM"]);
    expect(labels12).not.toContain("24:00");

    // An arbitrary 1 hour window starts at the local five minute marks.
    const hourFrom = Date.UTC(2026, 11, 22, 15, 30, 31) / 1000;
    const hour = timelineTicks(hourFrom, hourFrom + 3600, {
      dayFrom: hourFrom,
      dayBefore: hourFrom + 3600,
      density: 2,
      timeConfig: utc24,
    });
    expect(hour.filter((t) => t.major && t.label).map((t) => t.label)).toEqual(["15:45", "16:00", "16:15", "16:30"]);
    for (const tick of hour) {
      const d = new Date(tick.time * 1000);
      expect(d.getUTCSeconds()).toBe(0);
      expect(d.getUTCMinutes() % 5).toBe(0);
    }
  });

  it("formats timeline labels with the configured clock and timezone", () => {
    const utc24 = { timezone: "UTC", hour12: false };
    const utc12 = { timezone: "UTC", hour12: true };
    const t = Date.UTC(2026, 11, 22, 15, 30, 7) / 1000;
    expect(timeLabel(t, utc24)).toBe("15:30:07");
    expect(shortTimeLabel(t, utc24)).toBe("15:30");
    expect(timeLabel(t, utc12)).toBe("3:30:07 PM");
    expect(shortTimeLabel(t, utc12)).toBe("3:30 PM");
    expect(rangeLabelText(Date.UTC(2026, 11, 22, 23, 50) / 1000, Date.UTC(2026, 11, 23, 0, 20) / 1000, utc24)).toBe(
      "23:50:00 – 00:20:00 (+1d)",
    );
    expect(rangeLabelText(Date.UTC(2026, 11, 22, 13, 0) / 1000, Date.UTC(2026, 11, 22, 14, 0) / 1000, utc12)).toBe(
      "1:00:00 PM – 2:00:00 PM",
    );
    expect(clockEndLabel(Date.UTC(2026, 11, 23) / 1000, utc24)).toBe("24:00");
    expect(clockEndLabel(Date.UTC(2026, 11, 22, 15, 30) / 1000, utc24)).toBe("15:30");
    expect(clockEndLabel(Date.UTC(2026, 11, 23) / 1000, utc12)).toBe("12:00 AM");
  });

  it("draws rolling-window motion bins at their true epoch-aligned span", () => {
    const from = Date.UTC(2026, 11, 21, 15, 30, 31) / 1000;
    const before = from + 86400;
    const binStart = Date.UTC(2026, 11, 22, 15, 25, 0) / 1000;
    const nextBin = binStart + 300;
    const slots = dayMotionSlots(
      [
        { start_time: binStart, motion: 80, camera: "cam0" },
        { start_time: nextBin, motion: 90, camera: "cam1" },
      ],
      from,
      before,
    );
    // 289 grid cells cover the 24 h window from the epoch-aligned origin.
    expect(slots).toHaveLength(289);
    const slot = motionSlotAtTime(slots, binStart + 120);
    expect(slot).toMatchObject({ at: binStart, end: nextBin, motion: 80, cameras: ["cam0"] });
    const last = slots[slots.length - 1];
    expect(last).toMatchObject({ at: nextBin, end: before, motion: 90, cameras: ["cam1"] });
    const visible = visibleMotionSlots(slots, from, before);
    const drawn = visible.find((s) => s.at === binStart)!;
    expect(drawn.start).toBe(binStart);
    expect(drawn.startFrac).toBeCloseTo((binStart - from) / 86400, 8);
    expect(drawn.endFrac).toBeCloseTo((nextBin - from) / 86400, 8);
    // The first cell is clipped to the rolling start.
    expect(visible[0].start).toBe(from);
    expect(visible[0].at).toBeLessThan(from);
    expect(binRange(binStart + 60, from, before)).toEqual({ start: binStart, end: nextBin });
  });
});

describe("timeline selections and coordinates", () => {
  it("orders, clamps and widens ranges", () => {
    expect(normalizeRange(FROM + 7200, FROM + 3600, FROM, BEFORE)).toEqual({ start: FROM + 3600, end: FROM + 7200 });
    expect(normalizeRange(FROM - 50, FROM + 10, FROM, BEFORE, 60)).toEqual({ start: FROM, end: FROM + 60 });
    expect(normalizeRange(BEFORE + 500, BEFORE - 10, FROM, BEFORE, 60)).toEqual({ start: BEFORE - 60, end: BEFORE });
    expect(normalizeRange(FROM + 100, FROM + 100, FROM, BEFORE)).toEqual({ start: FROM + 100, end: FROM + 100 });
  });

  it("computes five minute bins aligned to the day", () => {
    expect(binRange(FROM + 370, FROM, BEFORE)).toEqual({ start: FROM + 300, end: FROM + 600 });
    expect(binRange(FROM + 10, FROM, BEFORE)).toEqual({ start: FROM, end: FROM + 300 });
    const last = binRange(BEFORE - 1, FROM, BEFORE);
    expect(last).toEqual({ start: BEFORE - 300, end: BEFORE });
    expect(binRange(BEFORE + 1000, FROM, BEFORE)).toEqual({ start: BEFORE - 300, end: BEFORE });
  });

  it("converts between fractions, positions and times", () => {
    expect(fractionOf(FROM + DAY / 2, FROM, BEFORE)).toBe(0.5);
    expect(fractionOf(BEFORE + 100, FROM, BEFORE)).toBe(1);
    expect(fractionOf(FROM, FROM, FROM)).toBe(0);
    expect(timeAtPosition(500, 0, 1000, FROM, BEFORE)).toBe(FROM + 12 * 3600);
    expect(timeAtPosition(0, 100, 1000, FROM, BEFORE)).toBe(FROM);
    expect(timeAtPosition(2000, 0, 1000, FROM, BEFORE)).toBe(BEFORE);
    expect(timeAtPosition(500, 0, 0, FROM, BEFORE)).toBe(FROM);
    expect(timeAtPosition(333, 0, 1000, FROM, BEFORE, false)).toBeCloseTo(FROM + 0.333 * DAY, 4);
  });

  it("builds day bounds", () => {
    const [from, before] = dayBounds("2026-12-22");
    expect(from).toBe(FROM);
    expect(before).toBe(BEFORE);
  });
});
