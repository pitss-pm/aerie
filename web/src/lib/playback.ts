// Helpers for the Playback page: recordings, timeline geometry, the mapping
// between playlist time and wall clock time, and snapshots.

import dayjs from "dayjs";
import type { Dayjs } from "dayjs";

// Recording is one entry of /api/{camera}/recordings. segment_size is MiB.
export type Recording = {
  id: string;
  start_time: number;
  end_time: number;
  duration: number;
  segment_size: number;
  motion: number;
  objects: number;
};

// SummaryHour and SummaryDay are what /api/{camera}/recordings/summary answers:
// recorded seconds, motion and events per local hour.
export type SummaryHour = { hour: string; events: number; motion: number; objects: number; duration: number };
export type SummaryDay = { day: string; events: number; hours: SummaryHour[] };

// MotionBin is one entry of /api/review/activity/motion.
export type MotionBin = { start_time: number; motion: number; camera: string };

// EventMark is what the timeline needs of an event.
export type EventMark = { start_time: number; label: string };

export type PlaybackRange = { from: number; to: number };
export type RecordingFilter = "all" | "motion" | "objects";

// MAX_SPAN is the longest range one playlist covers.
export const MAX_SPAN = 25 * 3600;
// DAY is the calendar day format the API and dayjs use.
export const DAY = "YYYY-MM-DD";
// MOTION_SCALE is the width of one motion bin in seconds.
export const MOTION_SCALE = 300;

// length shows a duration in seconds as hours, minutes and seconds.
export function length(s: number): string {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${sec}s` : `${sec}s`;
}

// formatPlaybackTime shows a position in a clip as m:ss or h:mm:ss.
export function formatPlaybackTime(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export const timeOf = (t: number, clock?: PlaybackClock) =>
  clock ? clockTime(t, clock) : dayjs.unix(t).format("HH:mm:ss");
export const hourOf = (t: number, clock?: PlaybackClock) =>
  clock ? clockHour(t, clock) : dayjs.unix(t).format("HH:mm");
export const dayKey = (t: number, timezone?: string) => zonedDayKey(t, timezone);

// --- Clock format and timezone ---------------------------------------------
// The UI reads ui.time_format and ui.timezone from /api/config. "24hour" and
// "12hour" are explicit; "browser" follows the browser locale's preference.
export type PlaybackClock = { hour12: boolean; timezone?: string };

export const DEFAULT_CLOCK: PlaybackClock = { hour12: false };

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function localeUses24Hour(): boolean {
  try {
    const hour = new Intl.DateTimeFormat(undefined, { hour: "numeric" })
      .formatToParts(new Date(2020, 0, 1, 13))
      .find((p) => p.type === "hour")?.value;
    return hour?.length === 2;
  } catch {
    return true;
  }
}

// validTimeZone returns the zone name when the browser knows it, so an
// unknown or typo'd ui.timezone falls back to the browser's zone instead of
// throwing RangeError from Intl.DateTimeFormat.
export function validTimeZone(timezone?: string | null): string | undefined {
  const tz = timezone?.trim();
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

export function clockFromConfig(ui?: { time_format?: string; timezone?: string } | null): PlaybackClock {
  const timezone = validTimeZone(ui?.timezone);
  const format = ui?.time_format;
  const hour12 = format === "12hour" ? true : format === "24hour" ? false : !localeUses24Hour();
  return { hour12, timezone };
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

function clockFormatter(hour12: boolean, timezone?: string): Intl.DateTimeFormat {
  const key = `${hour12 ? "12" : "24"}|${timezone ?? ""}`;
  let f = clockFormatters.get(key);
  if (!f) {
    const options: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: hour12 ? "h12" : "h23",
    };
    if (timezone) options.timeZone = timezone;
    try {
      f = new Intl.DateTimeFormat("en-US", options);
    } catch {
      // Never let an unusable timezone crash a render: keep the browser's.
      delete options.timeZone;
      f = new Intl.DateTimeFormat("en-US", options);
    }
    clockFormatters.set(key, f);
  }
  return f;
}

function clockFields(t: number, clock: PlaybackClock) {
  const out: Record<string, string> = {};
  for (const p of clockFormatter(clock.hour12, clock.timezone).formatToParts(new Date(t * 1000))) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  const period = clock.hour12 && out.dayPeriod ? ` ${out.dayPeriod}` : "";
  return { hour: out.hour, minute: out.minute, second: out.second, period };
}

function clockTime(t: number, clock: PlaybackClock): string {
  const p = clockFields(t, clock);
  return `${p.hour}:${p.minute}:${p.second}${p.period}`;
}

function clockHour(t: number, clock: PlaybackClock): string {
  const p = clockFields(t, clock);
  return `${p.hour}:${p.minute}${p.period}`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function zonedParts(t: number, timezone: string): { day: string; hour: number } {
  const out: Record<string, string> = {};
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  for (const p of f.formatToParts(new Date(t * 1000))) out[p.type] = p.value;
  return { day: `${out.year}-${out.month}-${out.day}`, hour: Number(out.hour) };
}

function zonedDayKey(t: number, timezone?: string): string {
  const tz = validTimeZone(timezone);
  if (!tz || tz === browserTimeZone()) return dayjs.unix(t).format(DAY);
  try {
    return zonedParts(t, tz).day;
  } catch {
    return dayjs.unix(t).format(DAY);
  }
}

// todayKey is the calendar date (YYYY-MM-DD) of an instant in the configured
// timezone, falling back to the browser's. Day navigation, the calendar's
// future limit and "Now" all use this so they agree with dayBounds, dayKey
// and the backend's summary buckets.
export function todayKey(timezone?: string, now = Date.now() / 1000): string {
  return zonedDayKey(now, timezone);
}

// pickerDayjs turns an instant into a Dayjs whose local fields are the
// configured wall clock time of that instant, so a time picker both displays
// and interprets the configured timezone's clock.
export function pickerDayjs(t: number, clock?: PlaybackClock): Dayjs {
  const tz = validTimeZone(clock?.timezone);
  if (!tz || tz === browserTimeZone()) return dayjs.unix(t);
  try {
    const out: Record<string, string> = {};
    for (const p of new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(t * 1000))) {
      if (p.type !== "literal") out[p.type] = p.value;
    }
    return dayjs(
      new Date(
        Number(out.year),
        Number(out.month) - 1,
        Number(out.day),
        Number(out.hour),
        Number(out.minute),
        Number(out.second),
      ),
    );
  } catch {
    return dayjs.unix(t);
  }
}

// zoneOffset is how many seconds the timezone is ahead of UTC at an instant.
function zoneOffset(t: number, timezone: string): number {
  const out: Record<string, string> = {};
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (const p of f.formatToParts(new Date(t * 1000))) out[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(out.year),
    Number(out.month) - 1,
    Number(out.day),
    Number(out.hour),
    Number(out.minute),
    Number(out.second),
  );
  return asUTC / 1000 - t;
}

function localWall(t: number, offsetAt: (t: number) => number): number {
  return t + offsetAt(t);
}

// localToInstant turns a local wall clock time (seconds as if UTC) into the
// first instant it names. A wall time skipped by a forward clock change maps
// to the first instant after the jump.
function localToInstant(wall: number, offsetAt: (t: number) => number): number {
  let t = wall - offsetAt(wall);
  for (let i = 0; i < 4; i++) {
    const next = wall - offsetAt(t);
    if (next === t) break;
    t = next;
  }
  if (localWall(t, offsetAt) < wall) {
    let lo = t;
    let hi = t + 7200;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (localWall(mid, offsetAt) >= wall) hi = mid;
      else lo = mid;
    }
    t = hi;
  }
  return t;
}

function parseDay(day: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return [1970, 1, 1];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const browserOffset = (t: number) => -new Date(t * 1000).getTimezoneOffset() * 60;

function offsetFor(timezone?: string): (t: number) => number {
  const tz = validTimeZone(timezone);
  if (tz && tz !== browserTimeZone()) {
    try {
      zoneOffset(0, tz);
      return (t) => zoneOffset(t, tz);
    } catch {
      // Unknown timezone name: fall back to the browser's.
    }
  }
  return (t) => -new Date(t * 1000).getTimezoneOffset() * 60;
}

// dayBounds is the [from, before) range in unix seconds a local day covers in
// the given timezone (the browser's when left out). Adding a day, rather than
// 24 hours, keeps it right when clocks change.
export function dayBounds(day: string, timezone?: string): [number, number] {
  const offsetAt = offsetFor(timezone);
  if (offsetAt === browserOffset) {
    const start = dayjs(day).startOf("day");
    return [start.unix(), start.add(1, "day").unix()];
  }
  const [y, m, d] = parseDay(day);
  const wallStart = Date.UTC(y, m - 1, d) / 1000;
  const wallNext = Date.UTC(y, m - 1, d + 1) / 1000;
  return [localToInstant(wallStart, offsetAt), localToInstant(wallNext, offsetAt)];
}

// HourSpan is one cell of the day's hour strip. index is the cell's position
// from the start of the day; hour is the local wall clock hour it starts in.
// On clock-change days there are 23 or 25 cells and index no longer equals
// hour: a skipped hour has no cell and a repeated hour has two.
export type HourSpan = { index: number; hour: number; key: string; from: number; to: number };

export function hourSpans(day: string, timezone?: string): HourSpan[] {
  const offsetAt = offsetFor(timezone);
  const [from, before] = dayBounds(day, timezone);
  const spans: HourSpan[] = [];
  let t = from;
  while (t < before) {
    const offset = offsetAt(t);
    let next = t + 3600;
    if (next >= before) {
      next = before;
    } else if (offsetAt(next - 1) !== offset) {
      // A clock change inside this hour: cut the cell at the change.
      let lo = t;
      let hi = next - 1;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (offsetAt(mid) === offset) lo = mid;
        else hi = mid;
      }
      next = hi;
    }
    if (next <= t) {
      t += 1;
      continue;
    }
    const local = ((t + offset) % 86400 + 86400) % 86400;
    const hour = Math.floor(local / 3600);
    spans.push({ index: spans.length, hour, key: pad2(hour), from: t, to: next });
    t = next;
  }
  return spans;
}

// hourRange is the wall clock range of one local hour of a day. On days with
// a repeated hour it returns the first occurrence; use hourSpans to tell them
// apart.
export function hourRange(day: string, hour: number, timezone?: string): PlaybackRange {
  const spans = hourSpans(day, timezone);
  const found = spans.find((s) => s.hour === hour);
  if (found) return { from: found.from, to: found.to };
  const start = dayjs(day).startOf("day").add(hour, "hour");
  return { from: start.unix(), to: start.add(1, "hour").unix() };
}

// hourSpanLabels gives each hour cell its start and end wall clock labels,
// e.g. "09:00" and "10:00", or "01:00" and "03:00" across a skipped hour.
function wallHourLabel(hour: number, clock?: PlaybackClock): string {
  const h = ((hour % 24) + 24) % 24;
  if (!clock?.hour12) return `${pad2(h)}:00`;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${pad2(h12)}:00 ${period}`;
}

export function hourSpanLabels(
  spans: HourSpan[],
  clock?: PlaybackClock,
  timezone?: string,
): { start: string; end: string }[] {
  const effective: PlaybackClock | undefined =
    clock || timezone ? { hour12: clock?.hour12 ?? false, timezone: clock?.timezone ?? timezone } : undefined;
  return spans.map((span, i) => {
    const start = hourOf(span.from, effective);
    const next = spans[i + 1];
    let end: string;
    if (next) {
      // Normally the next cell starts at the end of this hour; across a
      // skipped hour that shows 01:00 – 03:00, and in a repeated hour the
      // second cell starts at the same wall time so the hour ends at +1.
      end = next.hour > span.hour ? hourOf(next.from, effective) : wallHourLabel(span.hour + 1, effective);
    } else {
      end = effective?.hour12 ? wallHourLabel(24, effective) : "24:00";
    }
    return { start, end };
  });
}

// recordingEnd is when a recording stopped, falling back to its duration.
export function recordingEnd(r: Recording): number {
  return r.end_time > r.start_time ? r.end_time : r.start_time + r.duration;
}

// rangeLabel shows a wall clock range, noting when it runs into later days.
export function rangeLabel(from: number, to: number, clock?: PlaybackClock): string {
  const tz = clock?.timezone;
  const dayIndex = (t: number) => {
    if (tz && tz !== browserTimeZone()) {
      const [y, m, d] = zonedDayKey(t, tz).split("-").map(Number);
      return Date.UTC(y, m - 1, d) / 86400000;
    }
    const d = dayjs.unix(t);
    return Date.UTC(d.year(), d.month(), d.date()) / 86400000;
  };
  const days = dayIndex(to) - dayIndex(from);
  return `${timeOf(from, clock)} – ${timeOf(to, clock)}${days > 0 ? ` (+${days}d)` : ""}`;
}

// snapRange orders two times.
export function snapRange(a: number, b: number): PlaybackRange {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

// clampSpan limits a range to what one playlist can cover.
export function clampSpan(range: PlaybackRange, maxSpan = MAX_SPAN): PlaybackRange {
  const r = snapRange(range.from, range.to);
  return { from: r.from, to: Math.min(r.to, r.from + maxSpan) };
}

// overlaps tells whether any recording covers part of [from, to).
export function overlaps(list: Recording[], from: number, to: number): boolean {
  return list.some((r) => recordingEnd(r) > from && r.start_time < to);
}

// recordingAt finds the recording that covers a time. A time exactly on a
// recording's end belongs to the next recording when one starts there (start
// inclusive, end exclusive); the zero-remaining ending recording is only
// returned when nothing else contains the time, and callers reject a clip
// shorter than one second.
export function recordingAt(list: Recording[], t: number): Recording | undefined {
  return (
    list.find((r) => r.start_time <= t && t < recordingEnd(r)) ??
    list.find((r) => r.start_time <= t && t <= recordingEnd(r))
  );
}

// filterRecordings narrows the list for the recordings table.
export function filterRecordings(list: Recording[], filter: RecordingFilter): Recording[] {
  if (filter === "motion") return list.filter((r) => r.motion > 0);
  if (filter === "objects") return list.filter((r) => r.objects > 0);
  return list;
}

// totals adds up the duration, size and activity of a list of recordings.
export function totals(list: Recording[]) {
  return list.reduce(
    (a, r) => ({
      duration: a.duration + r.duration,
      bytes: a.bytes + r.segment_size * 1024 * 1024,
      motion: a.motion + (r.motion > 0 ? 1 : 0),
      objects: a.objects + (r.objects > 0 ? 1 : 0),
    }),
    { duration: 0, bytes: 0, motion: 0, objects: 0 },
  );
}

// Piece is one recording's part in the playlist of a range. offset is where
// it starts in the playlist, which leaves out the gaps between recordings.
export type Piece = { start: number; end: number; offset: number; duration: number };

// piecesForRange cuts recordings to [from, to], in order. Parts shorter than
// 50 ms are left out, as the server does when it builds a playlist.
export function piecesForRange(list: Recording[] | undefined, from: number, to: number): Piece[] {
  if (!list) return [];
  const out: Piece[] = [];
  let offset = 0;
  for (const r of [...list].sort((a, b) => a.start_time - b.start_time)) {
    const end = recordingEnd(r);
    const start = Math.max(from, r.start_time);
    const stop = Math.min(to, end);
    if (stop - start < 0.05) continue;
    const duration = stop - start;
    out.push({ start, end: stop, offset, duration });
    offset += duration;
  }
  return out;
}

// playlistDuration is how long the playlist of a clip lasts. Without the
// recordings it falls back to the span of the clip.
export function playlistDuration(list: Recording[] | undefined, clip: PlaybackRange | null): number {
  if (!clip) return 0;
  if (!list) return Math.max(0, clip.to - clip.from);
  return piecesForRange(list, clip.from, clip.to).reduce((a, p) => a + p.duration, 0);
}

// wallTimeAtPlaylistTime maps a time in the playlist back to the wall clock
// time of the recording being played, skipping gaps.
export function wallTimeAtPlaylistTime(list: Recording[] | undefined, clip: PlaybackRange, t: number): number {
  const time = Math.max(0, t);
  if (!list) return Math.min(clip.to, clip.from + time);
  const pieces = piecesForRange(list, clip.from, clip.to);
  if (pieces.length === 0) return clip.from;
  for (const p of pieces) {
    if (time < p.offset + p.duration) return p.start + (time - p.offset);
  }
  return pieces[pieces.length - 1].end;
}

// playlistTimeAtWallTime is the inverse of wallTimeAtPlaylistTime. It answers
// null when the time is outside the clip or in a gap between recordings.
export function playlistTimeAtWallTime(list: Recording[] | undefined, clip: PlaybackRange, wall: number): number | null {
  if (wall < clip.from || wall > clip.to) return null;
  if (!list) return wall - clip.from;
  for (const p of piecesForRange(list, clip.from, clip.to)) {
    if (wall >= p.start && wall <= p.end) return p.offset + (wall - p.start);
  }
  return null;
}

// nextRecording is the first recording that starts after a time.
export function nextRecording(list: Recording[], after: number): Recording | undefined {
  return [...list].filter((r) => r.start_time > after).sort((a, b) => a.start_time - b.start_time)[0];
}

export function summaryForDay(days: SummaryDay[] | undefined, day: string): SummaryDay | undefined {
  return days?.find((d) => d.day === day);
}

export function summaryHour(day: SummaryDay | undefined, hour: number): SummaryHour | undefined {
  const key = String(hour).padStart(2, "0");
  return day?.hours.find((h) => h.hour === key);
}

export function summaryTotals(hours: SummaryHour[]) {
  return hours.reduce(
    (a, h) => ({ duration: a.duration + h.duration, motion: a.motion + h.motion, events: a.events + h.events }),
    { duration: 0, motion: 0, events: 0 },
  );
}

// WallTime is a time of day as picked in a time picker.
export type WallTime = { hour: number; minute: number; second: number; millisecond?: number };

// wallTimeOnDay turns a wall clock time of day into a unix time on the day
// the spans belong to. On a repeated hour it picks the first occurrence; a
// skipped hour falls back to the day's offset.
export function wallTimeOnDay(dayFrom: number, spans: HourSpan[], t: WallTime): number {
  const span = spans.find((s) => s.hour === t.hour);
  const base = span ? span.from : dayFrom + t.hour * 3600;
  return base + t.minute * 60 + t.second + (t.millisecond ?? 0) / 1000;
}

// pickerRange resolves a same-day range picker value. Midnight as the end
// time means the end of the day; a pick that would cross midnight (end before
// start) is rejected with a message instead of silently moving to another day.
export function pickerRange(
  dayFrom: number,
  dayBefore: number,
  spans: HourSpan[],
  startT: WallTime,
  endT: WallTime,
): { range?: PlaybackRange; error?: string } {
  const start = wallTimeOnDay(dayFrom, spans, startT);
  let end = wallTimeOnDay(dayFrom, spans, endT);
  if (end <= start) {
    const midnight =
      endT.hour === 0 && endT.minute === 0 && endT.second === 0 && (endT.millisecond ?? 0) === 0;
    if (midnight) end = dayBefore;
    else return { error: "The range must end after it starts on the same day." };
  }
  const from = Math.max(dayFrom, Math.min(dayBefore, start));
  const to = Math.max(dayFrom, Math.min(dayBefore, end));
  if (to <= from) return { error: "The range must end after it starts on the same day." };
  return { range: { from, to } };
}

// motionBins places motion bins in the slots of a range, with null for empty
// slots so the timeline lines up with the hours under it.
export function motionBins(bins: MotionBin[], from: number, before: number, scale = MOTION_SCALE): (MotionBin | null)[] {
  const n = Math.max(1, Math.ceil((before - from) / scale));
  const out: (MotionBin | null)[] = Array.from({ length: n }, () => null);
  for (const b of bins) {
    const i = Math.floor((b.start_time - from) / scale);
    if (i >= 0 && i < out.length) out[i] = b;
  }
  return out;
}

// pct is where a time sits in [from, before], as a percentage.
export const pct = (t: number, from: number, before: number) =>
  before > from ? Math.min(100, Math.max(0, ((t - from) / (before - from)) * 100)) : 0;

// timeAtPct is the time at a percentage of [from, before].
export const timeAtPct = (p: number, from: number, before: number) =>
  from + (Math.min(100, Math.max(0, p)) / 100) * (before - from);

// snapshotUrl is the still the server takes from a recording at a time.
export function snapshotUrl(camera: string, t: number): string {
  return `/api/${encodeURIComponent(camera)}/recordings/${t.toFixed(3)}/snapshot.jpg`;
}

// snapshotFilename names a saved snapshot after the camera and its time.
export function snapshotFilename(camera: string, t: number): string {
  const safe = camera.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "camera";
  return `aerie-${safe}-${dayjs.unix(t).format("YYYYMMDD-HHmmss")}.jpg`;
}

// downloadSnapshot fetches the current frame and saves it as a file.
export async function downloadSnapshot(url: string, filename: string): Promise<void> {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) {
    let message = r.statusText;
    try {
      const data = (await r.json()) as { message?: string };
      message = data?.message || message;
    } catch {
      // not JSON: keep the status text
    }
    throw new Error(message || `The snapshot could not be saved (${r.status}).`);
  }
  const blob = await r.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers need the link to stay valid until the download starts.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// --- Address bar state ------------------------------------------------------
// The Playback view keeps camera, day, selected range and filter in the hash
// query (#/playback?camera=...&day=...&from=...&to=...&filter=...), so a
// reload, a shared link or Back/Forward restores the same view.

export type PlaybackHashState = {
  camera?: string;
  day?: string;
  range: PlaybackRange | null;
  filter: RecordingFilter;
  /** A jump from Events/Review: the epoch seconds to open at. */
  at?: number;
};

export function hashQuery(hash: string): string {
  const i = hash.indexOf("?");
  return i === -1 ? "" : hash.slice(i + 1);
}

export function validDay(raw: string | null | undefined): string | undefined {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const d = dayjs(raw);
  return d.isValid() && d.format(DAY) === raw ? raw : undefined;
}

const unixParam = (t: number) => String(Math.round(t * 1000) / 1000);

export function playbackStateFromHash(hash: string): PlaybackHashState {
  const q = new URLSearchParams(hashQuery(hash));
  const camera = q.get("camera")?.trim() || undefined;
  const day = validDay(q.get("day"));
  const rawFilter = q.get("filter");
  const filter: RecordingFilter = rawFilter === "motion" || rawFilter === "objects" ? rawFilter : "all";
  const from = Number(q.get("from"));
  const to = Number(q.get("to"));
  let range: PlaybackRange | null = null;
  if (q.has("from") && q.has("to") && Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > from) {
    range = clampSpan({ from, to });
  }
  const atRaw = q.get("at");
  const atNum = Number(atRaw);
  const at = atRaw !== null && Number.isFinite(atNum) && atNum > 0 ? atNum : undefined;
  return { camera, day, range, filter, at };
}

export function playbackHash(state: {
  camera?: string;
  day: string;
  range?: PlaybackRange | null;
  filter: RecordingFilter;
  /** When set, the link opens at this epoch time instead of a fixed range. */
  at?: number;
}): string {
  const q = new URLSearchParams();
  if (state.camera) q.set("camera", state.camera);
  q.set("day", state.day);
  if (state.at != null && state.at > 0) {
    q.set("at", unixParam(state.at));
  } else if (state.range && state.range.to > state.range.from) {
    q.set("from", unixParam(state.range.from));
    q.set("to", unixParam(state.range.to));
  }
  if (state.filter !== "all") q.set("filter", state.filter);
  return `#/playback?${q.toString()}`;
}

// --- Clip download ----------------------------------------------------------

// clipUrl is the endpoint that muxes a range's recordings into one MP4.
export function clipUrl(camera: string, range: PlaybackRange): string {
  return `/api/${encodeURIComponent(camera)}/start/${range.from.toFixed(3)}/end/${range.to.toFixed(3)}/clip.mp4`;
}

const safeCamera = (camera: string) => camera.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "camera";

// clipFilename names a downloaded clip after the camera and its start time.
export function clipFilename(camera: string, from: number): string {
  return `aerie-${safeCamera(camera)}-${dayjs.unix(from).format("YYYYMMDD-HHmmss")}.mp4`;
}

function saveBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers need the link to stay valid until the download starts.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// downloadClip fetches a clip and saves it under filename. The server muxes
// the recordings as the response streams, so this can take a while.
export async function downloadClip(url: string, filename: string): Promise<void> {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) {
    let message = r.statusText;
    try {
      const data = (await r.json()) as { message?: string };
      message = data?.message || message;
    } catch {
      // not JSON: keep the status text
    }
    throw new Error(message || `The clip could not be downloaded (${r.status}).`);
  }
  saveBlob(await r.blob(), filename);
}

// --- Playback speed and mute preferences ------------------------------------
// Saved in localStorage so they survive reloads and remounts. Keys are
// Playback's own; a Settings control for the default rate can share them.
export const PLAYBACK_RATE_KEY = "aerie-playback-rate";
export const PLAYBACK_MUTED_KEY = "aerie-playback-muted";
export const PLAYBACK_RATES = [0.5, 1, 2, 4, 8, 16] as const;
export const SAFARI_PLAYBACK_RATES = [0.5, 1, 2] as const;

// isSafari recognises Safari, including iOS Safari, where rates above 2x do
// not work reliably.
export function isSafari(ua?: string): boolean {
  const s = ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /Safari/i.test(s) && !/Chrome|Chromium|CriOS|Android|Firefox|FxiOS|Edg|OPR/i.test(s);
}

export function playbackRates(ua?: string): number[] {
  return isSafari(ua) ? [...SAFARI_PLAYBACK_RATES] : [...PLAYBACK_RATES];
}

// loadSavedPlaybackRate returns the player's saved rate only when it is
// supported on this browser; undefined lets the caller fall back to Settings.
export function loadSavedPlaybackRate(ua?: string): number | undefined {
  try {
    const raw = localStorage.getItem(PLAYBACK_RATE_KEY);
    const rate = raw == null ? NaN : Number(raw);
    if (playbackRates(ua).includes(rate)) return rate;
  } catch {
    // storage unavailable
  }
  return undefined;
}

export function loadPlaybackRate(ua?: string): number {
  return loadSavedPlaybackRate(ua) ?? 1;
}

export function savePlaybackRate(rate: number): void {
  try {
    localStorage.setItem(PLAYBACK_RATE_KEY, String(rate));
  } catch {
    // storage unavailable
  }
}

export function loadPlaybackMuted(): boolean {
  try {
    const raw = localStorage.getItem(PLAYBACK_MUTED_KEY);
    if (raw === "false") return false;
    if (raw === "true") return true;
  } catch {
    // storage unavailable
  }
  return true;
}

export function savePlaybackMuted(muted: boolean): void {
  try {
    localStorage.setItem(PLAYBACK_MUTED_KEY, muted ? "true" : "false");
  } catch {
    // storage unavailable
  }
}

// --- Timeline clock adapter -------------------------------------------------
// The shared timeline formats its labels in the browser's 24 hour clock. This
// converter formats those strings ("HH:mm" or "HH:mm:ss") in the configured
// clock and timezone for Playback's timeline adapter; it returns null when the
// timeline's own formatting already matches.

export function clockTextConverter(
  clock: PlaybackClock | undefined,
  from: number,
  before: number,
): ((text: string) => string) | null {
  if (!clock) return null;
  const tz = clock.timezone && clock.timezone !== browserTimeZone() ? clock.timezone : undefined;
  if (!clock.hour12 && !tz) return null;

  const map = new Map<string, string>();
  if (tz) {
    const start = Math.floor(from / 60) * 60;
    for (let t = start; t <= before + 60; t += 60) {
      const d = new Date(t * 1000);
      const key = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      if (!map.has(key)) map.set(key, hourOf(t, { hour12: clock.hour12, timezone: tz }));
    }
  }

  const insertSeconds = (base: string, ss: string | undefined): string => {
    if (!ss) return base;
    const m = /^(.*?)(\s+[AP]M)?$/.exec(base);
    if (!m) return base;
    return `${m[1]}:${ss}${m[2] ?? ""}`;
  };

  const convertToken = (hh: string, mm: string, ss: string | undefined): string | null => {
    const hour = Number(hh);
    const minute = Number(mm);
    if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) return null;
    if (hour === 24) {
      if (tz) return insertSeconds(hourOf(before, { hour12: clock.hour12, timezone: tz }), ss);
      return clock.hour12 ? `12:${pad2(minute)}${ss ? `:${ss}` : ""} AM` : null;
    }
    if (map.size > 0) {
      const base = map.get(`${pad2(hour)}:${pad2(minute)}`);
      if (!base) return null;
      return insertSeconds(base, ss);
    }
    const period = hour >= 12 ? "PM" : "AM";
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${pad2(h12)}:${pad2(minute)}${ss ? `:${ss}` : ""} ${period}`;
  };

  return (text: string) =>
    text.replace(
      /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/g,
      (whole: string, hh: string, mm: string, ss: string | undefined, offset: number, str: string) => {
        // Leave times that already carry an AM/PM suffix alone.
        if (/^\s*[AP]M\b/.test(str.slice(offset + whole.length))) return whole;
        const converted = convertToken(hh, mm, ss);
        return converted ?? whole;
      },
    );
}

// --- Day activity markers ---------------------------------------------------

export type EventSummaryGroup = { camera?: string; label?: string; day: string; count: number };

// eventDaysFromSummary sums /api/events/summary groups into a day -> count
// map for one camera, used for the calendar's event marker.
export function eventDaysFromSummary(groups: EventSummaryGroup[] | undefined, camera?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of groups ?? []) {
    if (!g?.day) continue;
    if (camera && g.camera && g.camera !== camera) continue;
    out[g.day] = (out[g.day] ?? 0) + (g.count || 0);
  }
  return out;
}
