// Pure helpers behind the Review page: day and rolling window bounds, time
// formatting in the configured timezone, motion timeline slots, event
// markers, time selection, filtering and grouping, plus the address-bar state
// and config parsing. Keeping them here makes the page easy to test without a
// browser.

import dayjs from "dayjs";
import type { Event } from "../types";

// Seconds per motion bin: five minutes, so a day is a few hundred bars.
export const BIN_SECONDS = 300;
// Events are drawn as at least two minutes wide on the timeline so short
// motions stay visible.
export const MIN_MARKER_SECONDS = 120;
// The node keeps at most 500 events in the last 24 hours; ask for all of them
// instead of the API's default page of 100.
export const REVIEW_EVENT_LIMIT = 500;
// How often the Review data refreshes while the page is visible.
export const REVIEW_REFRESH_MS = 30_000;
// Rolling window of the default "Last 24 Hours" view.
export const LAST_24_HOURS_SECONDS = 86_400;
// Motion review previews step in 15 second bins and 30 second segments, like
// the reference Motion tab.
export const MOTION_TILE_SCALE = 15;
export const MOTION_SEGMENT_SECONDS = 30;
// How many days the header offers beside the calendar.
export const QUICK_DAYS = 7;
// The most video a hover preview plays before it starts over, and how fast.
export const PREVIEW_CLIP_SECONDS = 8;
export const PREVIEW_SPEED = 2;
// How many seconds before an event Playback starts when opening it from Review.
export const REVIEW_PLAYBACK_PADDING = 4;

// One motion bin as /api/review/activity/motion returns it: unix seconds at the
// start of the bin, motion as a share of the busiest bin nearby, and the
// cameras that saw it (comma separated).
export type MotionBin = { start_time: number; motion: number; camera: string };

export type MotionSlot = { at: number; motion: number; cameras: string[] };

export type EventMarker = { event: Event; startFrac: number; endFrac: number; lane: number };

export type HourTick = { hour: number; time: number; label: string };

export type ReviewFilters = { cameras: string[]; labels: string[]; zones: string[]; query: string };

export type TimeSelection = { start: number; end: number; source: "drag" | "bin" };

export type ReviewMode = "last24h" | "day";
export type ReviewPageMode = "events" | "motion";

// --- Time configuration -------------------------------------------------------

export type TimeConfig = { timezone: string; hour12: boolean };

export type ConfigUi = {
  timezone?: string | null;
  time_format?: string | null;
  date_style?: string | null;
  time_style?: string | null;
};

type ConfigCamera = {
  zones?: Record<string, unknown> | null;
  objects?: { track?: string[] | null } | null;
  review?: {
    alerts?: { required_zones?: string[] | null } | null;
    detections?: { required_zones?: string[] | null } | null;
  } | null;
  ui?: { order?: number | null } | null;
};

export type ReviewConfigDoc = {
  ui?: ConfigUi | null;
  cameras?: Record<string, ConfigCamera | null> | null;
  camera_groups?: Record<string, { cameras?: string[] | null } | null> | null;
  zones?: Record<string, unknown> | string[] | null;
};

export type CameraGroup = { name: string; cameras: string[] };

export type ReviewConfigOptions = {
  time: TimeConfig;
  zones: string[];
  labels: string[];
  cameraGroups: CameraGroup[];
  cameraOrder: string[];
};

// browserTimezone is the fallback when the node config has no timezone.
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function validTimezone(timezone?: string | null): string | undefined {
  if (!timezone) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return undefined;
  }
}

// browserUses24Hour reads the browser locale's clock: an hour part of two
// digits at 13:00 means a 24-hour locale.
export function browserUses24Hour(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).formatToParts(new Date(2020, 0, 1, 13));
    const hour = parts.find((p) => p.type === "hour")?.value ?? "";
    return hour.length === 2;
  } catch {
    return false;
  }
}

// resolveTimeConfig turns the node's ui settings into the timezone and clock
// format the Review page uses, falling back to the browser for "browser".
export function resolveTimeConfig(ui?: ConfigUi | null): TimeConfig {
  const timezone = validTimezone(ui?.timezone) ?? browserTimezone();
  let hour12: boolean;
  if (ui?.time_format === "24hour") hour12 = false;
  else if (ui?.time_format === "12hour") hour12 = true;
  else hour12 = !browserUses24Hour();
  return { timezone, hour12 };
}

// DEFAULT_TIME keeps the pure helpers in 24-hour browser time when no config
// is passed, so direct callers (and tests) get stable 24-hour output.
const DEFAULT_TIME: TimeConfig = { timezone: browserTimezone(), hour12: false };

export type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

export function zonedParts(unixSeconds: number, timezone: string): ZonedParts {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const out: Record<string, number> = {};
  for (const part of dtf.formatToParts(new Date(unixSeconds * 1000))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

function zoneOffsetSeconds(timezone: string, unixSeconds: number): number {
  const p = zonedParts(unixSeconds, timezone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000;
  return asUTC - Math.floor(unixSeconds);
}

// zonedUnix converts a wall clock time in a timezone to unix seconds. It
// adjusts twice so times near clock changes land on the right side.
export function zonedUnix(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string,
): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  const first = zoneOffsetSeconds(timezone, wall);
  let ts = wall - first;
  const secondOffset = zoneOffsetSeconds(timezone, ts);
  if (secondOffset !== first) ts = wall - secondOffset;
  return Math.floor(ts);
}

// dayBounds returns [from, before) for one calendar day. Without a timezone
// it is the local day; with one it is the day in that zone, which is 23 or 25
// hours long on days that change clocks.
export function dayBounds(day: string, timezone?: string): [number, number] {
  const zone = validTimezone(timezone);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!zone || !match) {
    const start = dayjs(day).startOf("day");
    return [start.unix(), start.add(1, "day").unix()];
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const next = new Date(Date.UTC(year, month - 1, date + 1));
  return [
    zonedUnix(year, month, date, 0, 0, 0, zone),
    zonedUnix(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, 0, zone),
  ];
}

// last24hBounds is the rolling window ending at now.
export function last24hBounds(now: number): [number, number] {
  return [now - LAST_24_HOURS_SECONDS, now];
}

// formatTime formats a time of day in the configured timezone and clock.
// Twelve-hour clocks read like "8:45 AM"; 24-hour clocks like "08:45".
export function formatTime(unixSeconds: number, config: TimeConfig = DEFAULT_TIME, seconds = false): string {
  const p = zonedParts(unixSeconds, config.timezone);
  const minute = String(p.minute).padStart(2, "0");
  const sec = seconds ? ":" + String(p.second).padStart(2, "0") : "";
  if (!config.hour12) return `${String(p.hour).padStart(2, "0")}:${minute}${sec}`;
  const hour12 = p.hour % 12 || 12;
  const period = p.hour < 12 ? "AM" : "PM";
  return `${hour12}:${minute}${sec} ${period}`;
}

export function hourMinute(t: number, config: TimeConfig = DEFAULT_TIME): string {
  return formatTime(t, config, false);
}

export function clockTime(t: number, config: TimeConfig = DEFAULT_TIME): string {
  return formatTime(t, config, true);
}

// formatTimestamp is the full date and time shown in the drawer.
export function formatTimestamp(t: number, config: TimeConfig = DEFAULT_TIME, seconds = true): string {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: config.timezone,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(t * 1000));
  return `${date}, ${formatTime(t, config, seconds)}`;
}

// formatDayKey is the YYYY-MM-DD calendar key of an instant in a timezone.
export function formatDayKey(t: number, timezone: string = browserTimezone()): string {
  const p = zonedParts(t, timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function formatDayTitle(day: string): string {
  return dayjs(day).format("dddd, MMMM D, YYYY");
}

// quickDays are the days one click away in the header, newest first: today,
// yesterday and the days before them by weekday and date.
export function quickDays(today: string, days = QUICK_DAYS): { key: string; label: string }[] {
  return Array.from({ length: days }, (_, i) => {
    const day = dayjs(today).subtract(i, "day");
    return { key: day.format("YYYY-MM-DD"), label: i === 0 ? "Today" : i === 1 ? "Yesterday" : day.format("ddd D") };
  });
}

// previewClipUrl is the short clip a card plays on hover. It starts just before
// the event: the event's own clip has five seconds of padding first, in which
// nothing happens.
export function previewClipUrl(event: Pick<Event, "camera" | "start_time" | "end_time">): string {
  const from = event.start_time - 0.5;
  const to = Math.min((event.end_time ?? Infinity) + 0.5, from + PREVIEW_CLIP_SECONDS);
  return `/api/${encodeURIComponent(event.camera)}/start/${from.toFixed(3)}/end/${to.toFixed(3)}/clip.mp4`;
}

// nextHourStart advances one real hour from an hour boundary. Adding 3600
// seconds walks over skipped hours on spring-forward days and gives repeated
// hours on fall-back days; half-hour zones step to the next local hour mark.
function nextHourStart(t: number, config: TimeConfig): number {
  let next = t + 3600;
  const p = zonedParts(next, config.timezone);
  if (p.minute !== 0 || p.second !== 0) {
    next += (60 - p.minute) * 60 - p.second;
  }
  return next;
}

// --- Query, motion slots and ticks -------------------------------------------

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

// hourTicks returns the hour marks between from and before at real local hour
// boundaries in the configured timezone, so 23 and 25 hour days get the
// right number of marks and labels.
export function hourTicks(from: number, before: number, config: TimeConfig = DEFAULT_TIME): HourTick[] {
  const out: HourTick[] = [];
  if (before <= from) return out;
  const p = zonedParts(from, config.timezone);
  let cursor = zonedUnix(p.year, p.month, p.day, p.hour, 0, 0, config.timezone);
  let guard = 0;
  while (cursor < from && guard++ < 4) cursor = nextHourStart(cursor, config);
  guard = 0;
  while (cursor < before && guard++ < 80) {
    out.push({ hour: out.length, time: cursor, label: hourMinute(cursor, config) });
    cursor = nextHourStart(cursor, config);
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

// binWindow is the motion bin around t, aligned to the epoch bins the motion
// API returns and clipped to [from, before].
export function binWindow(t: number, from: number, before: number, scale = BIN_SECONDS): TimeSelection {
  const limit = Math.max(from, before - 1);
  const clamped = Math.min(Math.max(t, from), limit);
  const epochStart = Math.floor(clamped / scale) * scale;
  const start = Math.max(from, epochStart);
  const end = Math.max(start, Math.min(before, epochStart + scale));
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

// filterEvents applies the Review filters. Zones match the zones the event
// entered or the zones it is currently in, which is what the cards display.
export function filterEvents(events: Event[], filters: ReviewFilters): Event[] {
  const tokens = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (filters.cameras.length > 0 && !filters.cameras.includes(e.camera)) return false;
    if (filters.labels.length > 0 && !filters.labels.includes(e.label)) return false;
    if (filters.zones.length > 0) {
      const zones = new Set([...e.entered_zones, ...e.zones]);
      if (![...zones].some((z) => filters.zones.includes(z))) return false;
    }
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
// they started in (in the configured timezone), with the newest hour first.
export function groupEventsByHour(
  events: Event[],
  config: TimeConfig = DEFAULT_TIME,
): { hour: number; events: Event[] }[] {
  const byHour = new Map<number, Event[]>();
  for (const e of [...events].sort((a, b) => b.start_time - a.start_time || a.id.localeCompare(b.id))) {
    const p = zonedParts(e.start_time, config.timezone);
    const hour = zonedUnix(p.year, p.month, p.day, p.hour, 0, 0, config.timezone);
    const list = byHour.get(hour);
    if (list) list.push(e);
    else byHour.set(hour, [e]);
  }
  return [...byHour.entries()].sort((a, b) => b[0] - a[0]).map(([hour, list]) => ({ hour, events: list }));
}

// hourRangeEnd is the unix second of the next hour after an hour start, used
// for the group heading on days with clock changes.
export function hourRangeEnd(hour: number, config: TimeConfig = DEFAULT_TIME): number {
  return nextHourStart(hour, config);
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

// --- Config parsing -----------------------------------------------------------

// parseReviewConfig reads everything Review takes from /api/config: the clock
// and timezone, the configured zones and labels, and the camera groups. Any
// missing section quietly falls back to empty lists.
export function parseReviewConfig(doc?: ReviewConfigDoc | null): ReviewConfigOptions {
  const time = resolveTimeConfig(doc?.ui);
  const zones = new Set<string>();
  const labels = new Set<string>();
  const rawZones = doc?.zones;
  if (Array.isArray(rawZones)) {
    for (const z of rawZones) if (typeof z === "string" && z) zones.add(z);
  } else if (rawZones && typeof rawZones === "object") {
    for (const z of Object.keys(rawZones)) if (z) zones.add(z);
  }
  const ordered: { name: string; order: number; index: number }[] = [];
  let index = 0;
  for (const [name, cam] of Object.entries(doc?.cameras ?? {})) {
    if (!cam || typeof cam !== "object") continue;
    if (cam.zones && typeof cam.zones === "object") {
      for (const z of Object.keys(cam.zones)) if (z) zones.add(z);
    }
    for (const label of cam.objects?.track ?? []) if (label) labels.add(label);
    for (const z of cam.review?.alerts?.required_zones ?? []) if (z) zones.add(z);
    for (const z of cam.review?.detections?.required_zones ?? []) if (z) zones.add(z);
    const order = typeof cam.ui?.order === "number" ? cam.ui.order : index;
    ordered.push({ name, order, index });
    index++;
  }
  ordered.sort((a, b) => a.order - b.order || a.index - b.index);
  const cameraGroups: CameraGroup[] = [];
  for (const [name, group] of Object.entries(doc?.camera_groups ?? {})) {
    const list = Array.isArray(group?.cameras) ? [...new Set(group!.cameras!.filter(Boolean))] : [];
    if (name && list.length > 0) cameraGroups.push({ name, cameras: list });
  }
  return {
    time,
    zones: [...zones].sort((a, b) => a.localeCompare(b)),
    labels: [...labels].sort((a, b) => a.localeCompare(b)),
    cameraGroups,
    cameraOrder: ordered.map((c) => c.name),
  };
}

// --- Share and deep-link state -------------------------------------------------

export type ReviewUrlState = {
  mode: ReviewMode;
  day: string;
  cameras: string[];
  labels: string[];
  zones: string[];
  query: string;
  event?: string;
  group?: string;
  pageMode: ReviewPageMode;
};

export function isDayString(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid();
}

function parseListParam(raw: string | null | undefined): string[] {
  if (!raw || raw === "all") return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

function hashQuery(hash: string): string {
  const i = hash.indexOf("?");
  return i === -1 ? "" : hash.slice(i + 1);
}

// reviewStateFromHash reads the Review state from a hash route such as
// "#/review?cameras=cam0&day=2026-12-21&q=car&event=ev-1". A day or
// range=day selects that calendar day; otherwise the rolling Last 24 Hours
// window is the default. Without an explicit day the current day is taken in
// the configured timezone when one is known.
export function reviewStateFromHash(hash: string, timezone?: string): ReviewUrlState {
  const params = new URLSearchParams(hashQuery(hash));
  const rawDay = params.get("day");
  const zone = validTimezone(timezone) ?? browserTimezone();
  const day = isDayString(rawDay) ? rawDay : formatDayKey(Math.floor(Date.now() / 1000), zone);
  const range = params.get("range");
  let mode: ReviewMode = "last24h";
  if (range === "last24h" || range === "24h") mode = "last24h";
  else if (isDayString(rawDay) || range === "day") mode = "day";
  const event = params.get("event") || params.get("id") || undefined;
  const group = params.get("group") || undefined;
  return {
    mode,
    day,
    cameras: parseListParam(params.get("cameras") ?? params.get("camera")),
    labels: parseListParam(params.get("labels") ?? params.get("label")),
    zones: parseListParam(params.get("zones") ?? params.get("zone")),
    query: params.get("q") ?? "",
    event,
    group,
    pageMode: params.get("mode") === "motion" ? "motion" : "events",
  };
}

function addList(parts: string[], key: string, values: string[]) {
  if (values.length > 0) parts.push(key + "=" + values.map(encodeURIComponent).join(","));
}

// reviewStateToHash is the address-bar hash for a Review state, leaving out
// defaults so the canonical /review hash is clean.
export function reviewStateToHash(state: ReviewUrlState): string {
  const parts: string[] = [];
  if (state.mode === "day") {
    parts.push("range=day", "day=" + encodeURIComponent(state.day));
  }
  addList(parts, "cameras", state.cameras);
  addList(parts, "labels", state.labels);
  addList(parts, "zones", state.zones);
  if (state.query) parts.push("q=" + encodeURIComponent(state.query));
  if (state.group) parts.push("group=" + encodeURIComponent(state.group));
  if (state.event) parts.push("event=" + encodeURIComponent(state.event));
  if (state.pageMode === "motion") parts.push("mode=motion");
  return "#/review" + (parts.length > 0 ? "?" + parts.join("&") : "");
}

// playbackHashForEvent is the Playback deep link for an event: its camera, its
// day in the configured timezone and the start with a few seconds of padding.
export function playbackHashForEvent(event: Pick<Event, "camera" | "start_time">, config: TimeConfig = DEFAULT_TIME): string {
  return playbackHash(event.camera, event.start_time - REVIEW_PLAYBACK_PADDING, config);
}

// playbackHash is a Playback deep link for a camera at a wall clock time.
export function playbackHash(camera: string, at: number, config: TimeConfig = DEFAULT_TIME): string {
  const day = formatDayKey(at, config.timezone);
  return "#/playback?" + queryString({ camera, day, at: Math.round(at) });
}

// --- Motion review helpers ------------------------------------------------------

// motionSegmentAt is the 30 second segment containing t, kept inside the range.
export function motionSegmentAt(
  t: number,
  from: number,
  before: number,
  seconds = MOTION_SEGMENT_SECONDS,
): { start: number; end: number } {
  const limit = Math.max(from, before - 1);
  const clamped = Math.min(Math.max(t, from), limit);
  const start = from + Math.floor((clamped - from) / seconds) * seconds;
  const end = Math.min(before, Math.max(start + 1, start + seconds));
  return { start, end };
}

// binCameras lists the cameras in one motion bin.
export function binCameras(bin: MotionBin): string[] {
  return splitCameras(bin.camera ?? "");
}

// motionCamerasBetween lists the cameras with motion in [start, end).
export function motionCamerasBetween(bins: MotionBin[], start: number, end: number): Set<string> {
  const out = new Set<string>();
  for (const bin of bins) {
    if (bin.motion <= 0) continue;
    if (bin.start_time >= end || bin.start_time + MOTION_TILE_SCALE <= start) continue;
    for (const cam of binCameras(bin)) out.add(cam);
  }
  return out;
}

// nextMotionTime is the first motion bin start after a time, bounded by before.
export function nextMotionTime(bins: MotionBin[], after: number, before: number, cameras: string[] = []): number | undefined {
  const wanted = new Set(cameras);
  const sorted = [...bins].sort((a, b) => a.start_time - b.start_time);
  for (const bin of sorted) {
    if (bin.motion <= 0) continue;
    if (bin.start_time <= after || bin.start_time >= before) continue;
    if (wanted.size > 0 && !binCameras(bin).some((c) => wanted.has(c))) continue;
    return bin.start_time;
  }
  return undefined;
}

// prevMotionTime is the last motion bin start before a time, bounded by from.
export function prevMotionTime(bins: MotionBin[], beforeTime: number, from: number, cameras: string[] = []): number | undefined {
  const wanted = new Set(cameras);
  const sorted = [...bins].sort((a, b) => b.start_time - a.start_time);
  for (const bin of sorted) {
    if (bin.motion <= 0) continue;
    if (bin.start_time >= beforeTime || bin.start_time < from) continue;
    if (wanted.size > 0 && !binCameras(bin).some((c) => wanted.has(c))) continue;
    return bin.start_time;
  }
  return undefined;
}
