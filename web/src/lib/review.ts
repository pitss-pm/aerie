// Pure helpers behind the Review page: day bounds, motion timeline slots,
// event markers, time selection, filtering and grouping. Keeping them here
// makes the timeline and filter logic easy to test without a browser.

import dayjs from "dayjs";
import type { Event } from "../types";

// Seconds per motion bin: five minutes, so a day is a few hundred bars.
export const BIN_SECONDS = 300;
// Events are drawn as at least two minutes wide on the timeline so short
// motions stay visible.
export const MIN_MARKER_SECONDS = 120;

// One motion bin as /api/review/activity/motion returns it: unix seconds at the
// start of the bin, motion as a share of the busiest bin nearby, and the
// cameras that saw it (comma separated).
export type MotionBin = { start_time: number; motion: number; camera: string };

export type MotionSlot = { at: number; motion: number; cameras: string[] };

export type EventMarker = { event: Event; startFrac: number; endFrac: number; lane: number };

export type HourTick = { hour: number; time: number; label: string };

export type ReviewFilters = { cameras: string[]; labels: string[]; zones: string[]; query: string };

export type TimeSelection = { start: number; end: number; source: "drag" | "bin" };

// The seconds [from, before) a local calendar day covers. Adding a day, rather
// than 24 hours, keeps it right on days that change clocks.
export function dayBounds(day: string): [number, number] {
  const start = dayjs(day).startOf("day");
  return [start.unix(), start.add(1, "day").unix()];
}

// queryString builds a query string, leaving out empty values.
export function queryString(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") q.set(key, String(value));
  }
  return q.toString();
}

export function splitCameras(camera: string): string[] {
  return camera
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

// motionSlots places the bins that saw motion into every bin slot of the day,
// so gaps in the day line up with the hours under them. Bins that cross the
// start of the day are kept in the first slot; bins past the end are dropped.
export function motionSlots(bins: MotionBin[], from: number, before: number, scale = BIN_SECONDS): MotionSlot[] {
  const n = Math.max(1, Math.ceil((before - from) / scale));
  const out: MotionSlot[] = Array.from({ length: n }, (_, i) => ({ at: from + i * scale, motion: 0, cameras: [] }));
  for (const b of bins) {
    const i = Math.max(0, Math.floor((b.start_time - from) / scale));
    if (i >= n) continue;
    const slot = out[i];
    slot.motion = Math.max(slot.motion, b.motion);
    for (const cam of splitCameras(b.camera)) {
      if (!slot.cameras.includes(cam)) slot.cameras.push(cam);
    }
  }
  return out;
}

// hourTicks returns the hour marks of the day, at the real local hour even on
// days that change clocks.
export function hourTicks(from: number, before: number): HourTick[] {
  const start = dayjs(from * 1000);
  const out: HourTick[] = [];
  for (let hour = 0; hour < 24; hour++) {
    const t = start.add(hour, "hour");
    if (t.unix() >= before) break;
    out.push({ hour, time: t.unix(), label: t.format("HH:00") });
  }
  return out;
}

export function clampFraction(f: number): number {
  return Math.min(1, Math.max(0, f));
}

export function fractionOf(t: number, from: number, before: number): number {
  if (before <= from) return 0;
  return clampFraction((t - from) / (before - from));
}

export function timeAtFraction(f: number, from: number, before: number): number {
  return from + clampFraction(f) * (before - from);
}

// normalizeSelection puts the two ends of a drag in order, keeps them inside
// the day and widens a very short drag to at least minSpan seconds.
export function normalizeSelection(
  a: number,
  b: number,
  from: number,
  before: number,
  minSpan = 60,
  source: TimeSelection["source"] = "drag",
): TimeSelection {
  let start = Math.min(a, b);
  let end = Math.max(a, b);
  start = Math.min(before, Math.max(from, start));
  end = Math.min(before, Math.max(from, end));
  if (end - start < minSpan) {
    end = Math.min(before, start + minSpan);
    start = Math.max(from, end - minSpan);
  }
  return { start, end, source };
}

// binWindow is the motion bin around t, aligned to the start of the day.
export function binWindow(t: number, from: number, before: number, scale = BIN_SECONDS): TimeSelection {
  const limit = Math.max(from, before - 1);
  const clamped = Math.min(Math.max(t, from), limit);
  const start = from + Math.floor((clamped - from) / scale) * scale;
  const end = Math.min(before, start + scale);
  return { start, end, source: "bin" };
}

// eventEnd is when an event stops overlapping a range; an ongoing event never
// stops. A zero length event still overlaps the instant it starts.
export function eventEnd(e: Event): number {
  if (e.end_time == null) return Infinity;
  return Math.max(e.end_time, e.start_time + 1);
}

export function overlapsSelection(e: Event, selection: TimeSelection): boolean {
  return selection.end > selection.start && e.start_time < selection.end && eventEnd(e) > selection.start;
}

export function filterEvents(events: Event[], filters: ReviewFilters): Event[] {
  const tokens = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (filters.cameras.length > 0 && !filters.cameras.includes(e.camera)) return false;
    if (filters.labels.length > 0 && !filters.labels.includes(e.label)) return false;
    if (filters.zones.length > 0 && !e.entered_zones.some((z) => filters.zones.includes(z))) return false;
    if (tokens.length > 0) {
      const haystack = [e.camera, e.label, e.sub_label ?? "", ...e.entered_zones, ...e.zones, e.stationary ? "stationary" : "moving"]
        .join(" ")
        .toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) return false;
    }
    return true;
  });
}

export function countActiveFilters(filters: ReviewFilters): number {
  return (
    (filters.cameras.length > 0 ? 1 : 0) +
    (filters.labels.length > 0 ? 1 : 0) +
    (filters.zones.length > 0 ? 1 : 0) +
    (filters.query.trim() ? 1 : 0)
  );
}

// groupEventsByHour puts the newest events first, grouped under the local hour
// they started in, with the newest hour first.
export function groupEventsByHour(events: Event[]): { hour: number; events: Event[] }[] {
  const byHour = new Map<number, Event[]>();
  for (const e of [...events].sort((a, b) => b.start_time - a.start_time || a.id.localeCompare(b.id))) {
    const d = new Date(e.start_time * 1000);
    const hour = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime() / 1000);
    const list = byHour.get(hour);
    if (list) list.push(e);
    else byHour.set(hour, [e]);
  }
  return [...byHour.entries()].sort((a, b) => b[0] - a[0]).map(([hour, list]) => ({ hour, events: list }));
}

// eventMarkers places each event on the day timeline and assigns it to one of
// a few lanes so overlapping events stay visible.
export function eventMarkers(events: Event[], from: number, before: number, lanes = 2): EventMarker[] {
  const laneCount = Math.max(1, lanes);
  const laneEnds = Array.from({ length: laneCount }, () => -Infinity);
  const out: EventMarker[] = [];
  const sorted = [...events].sort((a, b) => a.start_time - b.start_time || a.id.localeCompare(b.id));
  for (const e of sorted) {
    if (e.start_time > before) continue;
    if (e.end_time != null && e.end_time < from) continue;
    const rawEnd = e.end_time != null ? Math.max(e.end_time, e.start_time + MIN_MARKER_SECONDS) : e.start_time + MIN_MARKER_SECONDS;
    const startFrac = fractionOf(e.start_time, from, before);
    const endFrac = Math.max(startFrac, fractionOf(rawEnd, from, before));
    let lane = laneEnds.findIndex((last) => last <= e.start_time);
    if (lane === -1) lane = laneEnds.indexOf(Math.min(...laneEnds));
    laneEnds[lane] = Math.max(laneEnds[lane] === -Infinity ? e.start_time : laneEnds[lane], Math.min(rawEnd, before));
    out.push({ event: e, startFrac, endFrac, lane });
  }
  return out;
}

// markerAt finds the event marker nearest to t, within tolerance seconds of
// its span. It backs clicks and hover on the event lane of the timeline.
export function markerAt(markers: EventMarker[], t: number, toleranceSeconds: number): EventMarker | undefined {
  let best: EventMarker | undefined;
  let bestDistance = Infinity;
  for (const m of markers) {
    const start = m.event.start_time;
    const end = Math.max(m.event.end_time ?? start + MIN_MARKER_SECONDS, start + MIN_MARKER_SECONDS);
    if (t < start - toleranceSeconds || t > end + toleranceSeconds) continue;
    const distance = Math.abs(t - start);
    if (best === undefined || distance < bestDistance) {
      best = m;
      bestDistance = distance;
    }
  }
  return best;
}

// nearestEventAt returns the event starting closest to t within tolerance.
export function nearestEventAt(events: Event[], t: number, tolerance = BIN_SECONDS): Event | undefined {
  let best: Event | undefined;
  let bestDistance = Infinity;
  for (const e of events) {
    const distance = Math.abs(e.start_time - t);
    if (distance <= tolerance && distance < bestDistance) {
      best = e;
      bestDistance = distance;
    }
  }
  return best;
}

// labelColor picks a colour for an event marker by label, falling back to the
// theme's primary colour.
const LABEL_COLORS: Record<string, string> = {
  person: "#1677ff",
  car: "#fa8c16",
  truck: "#d46b08",
  bus: "#d46b08",
  bicycle: "#13c2c2",
  motorcycle: "#13c2c2",
  dog: "#722ed1",
  cat: "#722ed1",
  bird: "#eb2f96",
  face: "#2f54eb",
  license_plate: "#a0d911",
};

export function labelColor(label: string, fallback = "#0aac8b"): string {
  return LABEL_COLORS[label] ?? fallback;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function hourMinute(t: number): string {
  const d = new Date(t * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function clockTime(t: number): string {
  const d = new Date(t * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function percent(v: number): string {
  return Math.round(v * 100) + "%";
}

// formatDuration says how long an event was, in the shortest round terms.
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}
