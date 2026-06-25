// Helpers for the Playback page: recordings, timeline geometry, the mapping
// between playlist time and wall clock time, and snapshots.

import dayjs from "dayjs";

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

export const timeOf = (t: number) => dayjs.unix(t).format("HH:mm:ss");
export const hourOf = (t: number) => dayjs.unix(t).format("HH:mm");
export const dayKey = (t: number) => dayjs.unix(t).format(DAY);

// dayBounds is the [from, before) range in unix seconds a local day covers.
// Adding a day, rather than 24 hours, keeps it right when clocks change.
export function dayBounds(day: string): [number, number] {
  const start = dayjs(day).startOf("day");
  return [start.unix(), start.add(1, "day").unix()];
}

// recordingEnd is when a recording stopped, falling back to its duration.
export function recordingEnd(r: Recording): number {
  return r.end_time > r.start_time ? r.end_time : r.start_time + r.duration;
}

// rangeLabel shows a wall clock range, noting when it runs into later days.
export function rangeLabel(from: number, to: number): string {
  const a = dayjs.unix(from);
  const b = dayjs.unix(to);
  const days = b.startOf("day").diff(a.startOf("day"), "day");
  return `${a.format("HH:mm:ss")} – ${b.format("HH:mm:ss")}${days > 0 ? ` (+${days}d)` : ""}`;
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

// recordingAt finds the recording that covers a time.
export function recordingAt(list: Recording[], t: number): Recording | undefined {
  return list.find((r) => r.start_time <= t && t <= recordingEnd(r));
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

// hourRange is the wall clock range of one local hour of a day.
export function hourRange(day: string, hour: number): PlaybackRange {
  const start = dayjs(day).startOf("day").add(hour, "hour");
  return { from: start.unix(), to: start.add(1, "hour").unix() };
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
