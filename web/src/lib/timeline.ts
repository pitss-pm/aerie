// Pure helpers behind the shared timeline: event spans clamped to a window,
// motion bins, recording coverage, selection ranges, zoom and pan math, ticks
// and the minimap geometry. Nothing here touches the DOM, so every rule the
// timeline draws by can be tested on its own.

import dayjs from "dayjs";
import {
  browserTimezone,
  formatDayKey,
  formatTime,
  hourTicks,
  labelColor,
  zonedParts,
  zonedUnix,
  type TimeConfig,
} from "./review";

// Timeline events are structural: the full API event works, and so does the
// shorter shape older timeline tests pass.
export type TimelineEvent = {
  id?: string;
  camera?: string;
  label: string;
  sub_label?: string | null;
  start_time: number;
  end_time?: number | null;
  score?: number;
  top_score?: number;
  stationary?: boolean;
  zones?: string[];
  entered_zones?: string[];
  has_clip?: boolean;
  has_snapshot?: boolean;
};

export type MotionBinLike = { start_time: number; motion: number; camera?: string };

export type RecordingLike = {
  id: string;
  start_time: number;
  end_time?: number | null;
  duration?: number;
  motion?: number;
};

export type TimeRange = { start: number; end: number };
export type ViewWindow = { from: number; before: number; span: number; center: number };

// Very short events still get a visible amount of time on the track. The
// component also keeps a minimum pixel width so they cannot vanish at 24h.
export const MIN_EVENT_SPAN = 120;
export const MIN_EVENT_WIDTH_PX = 6;
export const MOTION_BIN_SECONDS = 300;
export const DRAG_THRESHOLD_PX = 3;

// Three zoom levels: the whole day, six hours and one hour.
export const ZOOM_LEVELS = [
  { label: "24h", seconds: 0 },
  { label: "6h", seconds: 21_600 },
  { label: "1h", seconds: 3_600 },
] as const;
export const MAX_ZOOM_INDEX = ZOOM_LEVELS.length - 1;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampFraction(fraction: number): number {
  return clamp(fraction, 0, 1);
}

export function clampTime(time: number, from: number, before: number): number {
  return clamp(time, from, before);
}

export function fractionOf(time: number, from: number, before: number): number {
  if (before <= from) return 0;
  return clampFraction((time - from) / (before - from));
}

export function timeAtFraction(fraction: number, from: number, before: number): number {
  return from + clampFraction(fraction) * (before - from);
}

// timeAtPosition converts a pointer x inside a track rect into a time. The
// default rounds to whole seconds, which keeps displayed clock times exact.
export function timeAtPosition(
  clientX: number,
  left: number,
  width: number,
  from: number,
  before: number,
  roundSeconds = true,
): number {
  if (width <= 0 || before <= from) return from;
  const time = timeAtFraction((clientX - left) / width, from, before);
  return roundSeconds ? Math.round(time) : time;
}

export function orderRange(a: number, b: number): TimeRange {
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

// normalizeRange orders two ends, keeps them inside [from, before] and widens
// a very short range to at least minSpan seconds.
export function normalizeRange(
  a: number,
  b: number,
  from: number,
  before: number,
  minSpan = 0,
): TimeRange {
  let start = clamp(Math.min(a, b), from, before);
  let end = clamp(Math.max(a, b), from, before);
  if (minSpan > 0 && end - start < minSpan) {
    end = Math.min(before, start + minSpan);
    start = Math.max(from, end - minSpan);
  }
  return { start, end };
}

// binRange is the motion bin (5 minutes by default) containing a time. The
// motion API groups bins on epoch boundaries (start / scale * scale), so the
// range uses the same grid and is clipped to [from, before].
export function binRange(time: number, from: number, before: number, scale = MOTION_BIN_SECONDS): TimeRange {
  const limit = Math.max(from, before - 1);
  const t = clamp(time, from, limit);
  const epochStart = Math.floor(t / scale) * scale;
  const start = Math.max(from, epochStart);
  const end = Math.max(start, Math.min(before, epochStart + scale));
  return { start, end };
}

export function eventIsOngoing(event: TimelineEvent): boolean {
  return event.end_time == null;
}

// eventDisplayEnd is the end a span is drawn to. An ended event lasts at least
// MIN_EVENT_SPAN seconds; an ongoing event runs to now when now is inside the
// window, and otherwise to the end of the window.
export function eventDisplayEnd(
  event: TimelineEvent,
  windowBefore: number,
  now = Date.now() / 1000,
): number {
  const start = event.start_time;
  if (event.end_time != null && Number.isFinite(event.end_time)) {
    return Math.max(event.end_time, start + MIN_EVENT_SPAN);
  }
  const horizon = now >= start && now <= windowBefore ? now : windowBefore;
  return Math.max(horizon, start + MIN_EVENT_SPAN);
}

// A zero length event still overlaps the instant it starts; an ongoing event
// never stops.
export function eventOverlapsRange(event: TimelineEvent, range: TimeRange): boolean {
  if (!(range.end > range.start)) return false;
  const end = event.end_time == null ? Infinity : Math.max(event.end_time, event.start_time + 1);
  return event.start_time < range.end && end > range.start;
}

export const overlapsRange = eventOverlapsRange;

export type TimelineSpan = {
  event: TimelineEvent;
  start: number;
  end: number;
  startFrac: number;
  endFrac: number;
  lane: number;
  ongoing: boolean;
  clippedStart: boolean;
  clippedEnd: boolean;
};

// eventSpans clamps every event to [from, before], gives it a minimum duration
// and packs the spans into a few lanes so overlapping events stay visible.
export function eventSpans(
  events: TimelineEvent[],
  from: number,
  before: number,
  lanes = 2,
  now = Date.now() / 1000,
): TimelineSpan[] {
  if (before <= from) return [];
  const laneCount = Math.max(1, Math.floor(lanes));
  const laneEnds = Array.from({ length: laneCount }, () => -Infinity);
  const sorted = [...events].sort(
    (a, b) =>
      a.start_time - b.start_time ||
      String(a.id ?? "").localeCompare(String(b.id ?? "")) ||
      a.label.localeCompare(b.label),
  );
  const out: TimelineSpan[] = [];
  for (const event of sorted) {
    const rawStart = event.start_time;
    const rawEnd = eventDisplayEnd(event, before, now);
    if (rawStart >= before) continue;
    if (rawEnd <= from) continue;
    const start = Math.max(from, rawStart);
    const end = Math.min(before, rawEnd);
    if (end <= start) continue;
    let lane = laneEnds.findIndex((last) => last <= start);
    if (lane === -1) {
      lane = 0;
      for (let i = 1; i < laneCount; i++) if (laneEnds[i] < laneEnds[lane]) lane = i;
    }
    laneEnds[lane] = end;
    out.push({
      event,
      start,
      end,
      startFrac: fractionOf(start, from, before),
      endFrac: fractionOf(end, from, before),
      lane,
      ongoing: eventIsOngoing(event),
      clippedStart: rawStart < from,
      clippedEnd: rawEnd > before,
    });
  }
  return out;
}

// spanAtTime finds the event span at a time: a containing span wins over a
// near one, and the shortest containing span wins when several overlap.
export function spanAtTime(
  spans: TimelineSpan[],
  time: number,
  toleranceSeconds = 0,
): TimelineSpan | undefined {
  let best: TimelineSpan | undefined;
  let bestScore = Infinity;
  for (const span of spans) {
    const distance = time < span.start ? span.start - time : time > span.end ? time - span.end : 0;
    if (distance > toleranceSeconds) continue;
    const score = distance === 0 ? span.end - span.start : 1e9 + distance * 1000 + (span.end - span.start);
    if (score < bestScore) {
      best = span;
      bestScore = score;
    }
  }
  return best;
}

// nearestEventStart finds the event starting closest to time within tolerance.
export function nearestEventStart(events: TimelineEvent[], time: number, tolerance: number): TimelineEvent | undefined {
  let best: TimelineEvent | undefined;
  let distance = Infinity;
  for (const event of events) {
    const d = Math.abs(event.start_time - time);
    if (d <= tolerance && d < distance) {
      best = event;
      distance = d;
    }
  }
  return best;
}

export function recordingStop(recording: RecordingLike): number {
  const end = recording.end_time;
  if (end != null && end > recording.start_time) return end;
  return recording.start_time + Math.max(0, recording.duration ?? 0);
}

export type RecordingSpan = {
  recording: RecordingLike;
  start: number;
  end: number;
  startFrac: number;
  endFrac: number;
};

export function recordingSpans(
  recordings: RecordingLike[],
  from: number,
  before: number,
): RecordingSpan[] {
  if (before <= from) return [];
  const out: RecordingSpan[] = [];
  for (const recording of [...recordings].sort((a, b) => a.start_time - b.start_time)) {
    const start = Math.max(from, recording.start_time);
    const end = Math.min(before, recordingStop(recording));
    if (end <= start) continue;
    out.push({
      recording,
      start,
      end,
      startFrac: fractionOf(start, from, before),
      endFrac: fractionOf(end, from, before),
    });
  }
  return out;
}

// recordingAtTime finds the recording that covers a time: start inclusive and
// end exclusive, so a time on the boundary between two contiguous recordings
// belongs to the later one (matching recordingAt on the Playback page).
export function recordingAtTime(recordings: RecordingLike[], time: number): RecordingLike | undefined {
  return (
    recordings.find((r) => r.start_time <= time && time < recordingStop(r)) ??
    recordings.find((r) => r.start_time <= time && time <= recordingStop(r))
  );
}

export function recordingsOverlap(recordings: RecordingLike[], from: number, to: number): boolean {
  return recordings.some((r) => recordingStop(r) > from && r.start_time < to);
}

// Motion bins on the same epoch grid the API uses, so a rolling window that
// starts mid-bin still draws each bin over its true time span. The grid is
// clipped to [dayFrom, dayBefore] when drawn.
export type MotionSlot = {
  index: number;
  at: number;
  end: number;
  motion: number;
  cameras: string[];
};

export function dayMotionSlots(
  motion: MotionBinLike[],
  dayFrom: number,
  dayBefore: number,
  scale = MOTION_BIN_SECONDS,
): MotionSlot[] {
  const origin = Math.floor(dayFrom / scale) * scale;
  const count = Math.max(1, Math.ceil((dayBefore - origin) / scale));
  const slots: MotionSlot[] = Array.from({ length: count }, (_, index) => {
    const at = origin + index * scale;
    return {
      index,
      at,
      end: Math.min(dayBefore, at + scale),
      motion: 0,
      cameras: [],
    };
  });
  for (const bin of motion) {
    let index = Math.floor((bin.start_time - origin) / scale);
    if (index < 0) {
      // A bin that only overlaps the window start belongs to the first slot;
      // bins entirely before the window are dropped.
      if (bin.start_time + scale <= dayFrom) continue;
      index = 0;
    }
    if (index >= count) continue;
    const slot = slots[index];
    slot.motion = Math.max(slot.motion, bin.motion);
    for (const camera of (bin.camera ?? "").split(",")) {
      const name = camera.trim();
      if (name && !slot.cameras.includes(name)) slot.cameras.push(name);
    }
  }
  return slots;
}

export type VisibleMotionSlot = MotionSlot & {
  start: number;
  stop: number;
  startFrac: number;
  endFrac: number;
};

// visibleMotionSlots clips the day's bins to the visible window, leaving out
// the ones that cannot be seen at the current zoom.
export function visibleMotionSlots(
  slots: MotionSlot[],
  from: number,
  before: number,
): VisibleMotionSlot[] {
  if (before <= from) return [];
  const out: VisibleMotionSlot[] = [];
  for (const slot of slots) {
    if (slot.end <= from || slot.at >= before) continue;
    const start = Math.max(from, slot.at);
    const stop = Math.min(before, slot.end);
    if (stop <= start) continue;
    out.push({
      ...slot,
      start,
      stop,
      startFrac: fractionOf(start, from, before),
      endFrac: fractionOf(stop, from, before),
    });
  }
  return out;
}

export function motionSlotAtTime(slots: MotionSlot[], time: number, scale = MOTION_BIN_SECONDS): MotionSlot | undefined {
  if (slots.length === 0) return undefined;
  const dayFrom = slots[0].at;
  const index = Math.floor((time - dayFrom) / scale);
  if (index < 0 || index >= slots.length) return undefined;
  return slots[index];
}

// Zoom math. The view always stays inside the day and, unless it is the full
// day, stays exactly at the chosen span while sliding along the day.

export function clampZoomIndex(level: number): number {
  return clamp(Math.round(level), 0, MAX_ZOOM_INDEX);
}

export function zoomSpan(dayFrom: number, dayBefore: number, level: number): number {
  const full = Math.max(0, dayBefore - dayFrom);
  const seconds = ZOOM_LEVELS[clampZoomIndex(level)].seconds;
  return seconds <= 0 ? full : Math.min(full, seconds);
}

export function clampViewCenter(
  center: number,
  dayFrom: number,
  dayBefore: number,
  span: number,
): number {
  const full = Math.max(0, dayBefore - dayFrom);
  if (full <= 0) return dayFrom;
  if (span >= full) return dayFrom + full / 2;
  const half = span / 2;
  return clamp(center, dayFrom + half, dayBefore - half);
}

export function timelineView(
  dayFrom: number,
  dayBefore: number,
  level: number,
  anchor: number,
): ViewWindow {
  const full = Math.max(0, dayBefore - dayFrom);
  if (full <= 0) return { from: dayFrom, before: dayBefore, span: 0, center: dayFrom };
  const span = zoomSpan(dayFrom, dayBefore, level);
  const center = clampViewCenter(anchor, dayFrom, dayBefore, span);
  if (span >= full) {
    return { from: dayFrom, before: dayBefore, span: full, center: dayFrom + full / 2 };
  }
  let from = center - span / 2;
  let before = center + span / 2;
  if (from < dayFrom) {
    from = dayFrom;
    before = dayFrom + span;
  }
  if (before > dayBefore) {
    before = dayBefore;
    from = dayBefore - span;
  }
  return { from, before, span, center: (from + before) / 2 };
}

// zoomAnchor keeps the playhead in place when zooming, falling back to the
// middle of the visible window when the playhead is elsewhere or unset.
export function zoomAnchor(view: ViewWindow, cursor: number | null | undefined): number {
  if (cursor != null && cursor >= view.from && cursor <= view.before) return cursor;
  return view.center;
}

export function panCenter(
  dayFrom: number,
  dayBefore: number,
  level: number,
  center: number,
  deltaSeconds: number,
): number {
  const span = zoomSpan(dayFrom, dayBefore, level);
  return clampViewCenter(center + deltaSeconds, dayFrom, dayBefore, span);
}

export function canPanEarlier(view: ViewWindow, dayFrom: number): boolean {
  return view.from > dayFrom + 0.5;
}

export function canPanLater(view: ViewWindow, dayBefore: number): boolean {
  return view.before < dayBefore - 0.5;
}

// Ticks adapt to how wide the visible window is: hours across the day, half
// hour marks at six hours, and five minute marks with quarter hour labels in
// the last hour. Marks sit on real wall-clock boundaries in the configured
// timezone, so a rolling window that starts at an arbitrary second still
// labels the real time under every mark.

export type TimelineTick = {
  time: number;
  label: string;
  major: boolean;
  frac: number;
};

// TickLabelFormatter formats a ruler tick from its instant. dayEnd marks the
// last tick at the end of the day; minuteLabels is set when the view spans an
// hour or less.
export type TickLabelFormatter = (time: number, minuteLabels: boolean, dayEnd: boolean) => string;

export type TickOptions = {
  dayFrom: number;
  dayBefore: number;
  // How many hours between labels across a full day (2 on wide screens, 6 on
  // phones).
  density?: number;
  // Optional label formatter override (Playback) on top of timeConfig.
  label?: TickLabelFormatter;
  // Clock and timezone for labels; defaults to 24-hour browser time.
  timeConfig?: TimeConfig;
};

function defaultTimeConfig(): TimeConfig {
  return { timezone: browserTimezone(), hour12: false };
}

function isLocalMidnight(time: number, timezone: string): boolean {
  const p = zonedParts(time, timezone);
  return p.hour === 0 && p.minute === 0 && p.second === 0;
}

// clockEndLabel formats the end of a window: true local midnight reads as
// 24:00 on a 24-hour clock (12:00 AM on a 12-hour clock), every other instant
// shows its real wall clock time.
export function clockEndLabel(time: number, config?: TimeConfig): string {
  const cfg = config ?? defaultTimeConfig();
  if (isLocalMidnight(time, cfg.timezone) && !cfg.hour12) return "24:00";
  return formatTime(time, cfg, false);
}

function tickLabel(time: number, before: number, config: TimeConfig): string {
  if (Math.abs(time - before) < 0.5) return clockEndLabel(time, config);
  return formatTime(time, config, false);
}

// applyTickLabel lets a page with its own clock formatter (Playback) override
// the major tick labels while keeping the timezone-aware tick positions.
function applyTickLabel(ticks: TimelineTick[], from: number, before: number, options: TickOptions): TimelineTick[] {
  if (!options.label) return ticks;
  const minuteLabels = before - from <= 3600 + 0.5;
  return ticks.map((tick) =>
    tick.major
      ? { ...tick, label: options.label!(tick.time, minuteLabels, Math.abs(tick.time - options.dayBefore) < 0.5) }
      : tick,
  );
}

function hourBoundaries(from: number, before: number, config: TimeConfig): number[] {
  // hourTicks includes the closing boundary too; ask just past it so a day
  // ending at local midnight gets its 24:00 mark.
  return hourTicks(from, before + 0.5, config).map((tick) => tick.time);
}

export function timelineTicks(from: number, before: number, options: TickOptions): TimelineTick[] {
  const span = before - from;
  if (span <= 0) return [];
  const config = options.timeConfig ?? defaultTimeConfig();
  const density = Math.max(1, Math.round(options.density ?? 6));
  const eps = 0.5;
  const out: TimelineTick[] = [];

  if (span <= 3_600 + eps) {
    // Five minute marks on local wall-clock boundaries, quarter hour labels.
    const p = zonedParts(from, config.timezone);
    let cursor = zonedUnix(p.year, p.month, p.day, p.hour, Math.floor(p.minute / 5) * 5, 0, config.timezone);
    let guard = 0;
    while (cursor < from - eps && guard++ < 4) cursor += 300;
    guard = 0;
    while (cursor <= before + eps && guard++ < 32) {
      if (cursor >= from - eps) {
        const local = zonedParts(cursor, config.timezone);
        const major = local.minute % 15 === 0;
        out.push({
          time: cursor,
          label: major ? tickLabel(cursor, before, config) : "",
          major,
          frac: fractionOf(cursor, from, before),
        });
      }
      cursor += 300;
    }
    return applyTickLabel(out, from, before, options);
  }

  if (span <= 6 * 3_600 + eps) {
    const hours = hourBoundaries(from, before, config);
    for (const hour of hours) {
      if (hour < from - eps || hour > before + eps) continue;
      out.push({
        time: hour,
        label: tickLabel(hour, before, config),
        major: true,
        frac: fractionOf(hour, from, before),
      });
      const half = hour + 1_800;
      if (half > hour + eps && half <= before + eps) {
        out.push({
          time: half,
          label: "",
          major: false,
          frac: fractionOf(half, from, before),
        });
      }
    }
    return applyTickLabel(out, from, before, options);
  }

  const hours = hourBoundaries(from, before, config);
  hours.forEach((hour, index) => {
    if (hour < from - eps || hour > before + eps) return;
    const closing = Math.abs(hour - before) < eps && isLocalMidnight(hour, config.timezone);
    const major = closing || index % density === 0;
    out.push({
      time: hour,
      label: major ? tickLabel(hour, before, config) : "",
      major,
      frac: fractionOf(hour, from, before),
    });
  });
  const last = out.length > 0 ? out[out.length - 1].time : undefined;
  // A rolling window ends at an arbitrary second: mark its real end time so
  // the axis neither stops at the last full hour nor claims 24:00.
  if (last === undefined || before - last > eps) {
    out.push({
      time: before,
      label: tickLabel(before, before, config),
      major: true,
      frac: 1,
    });
  }
  return applyTickLabel(out, from, before, options);
}

// Time and range labels shared by the timeline header, tooltips and pills.
// They follow the configured clock and timezone, defaulting to 24-hour
// browser time when a caller passes no config.

export function timeLabel(time: number, config?: TimeConfig): string {
  return formatTime(time, config ?? defaultTimeConfig(), true);
}

export function shortTimeLabel(time: number, config?: TimeConfig): string {
  return formatTime(time, config ?? defaultTimeConfig(), false);
}

export function rangeLabelText(from: number, to: number, config?: TimeConfig): string {
  const cfg = config ?? defaultTimeConfig();
  const a = formatTime(from, cfg, true);
  const b = formatTime(to, cfg, true);
  const dayMs = (t: number) => Date.parse(formatDayKey(t, cfg.timezone) + "T00:00:00Z");
  const days = Math.round((dayMs(to) - dayMs(from)) / 86_400_000);
  return `${a} – ${b}${days > 0 ? ` (+${days}d)` : ""}`;
}

export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

// dayBounds is the [from, before) range in unix seconds a local calendar day
// covers. Adding a day rather than 24 hours keeps it right on clock changes.
export function dayBounds(day: string): [number, number] {
  const start = dayjs(day).startOf("day");
  return [start.unix(), start.add(1, "day").unix()];
}

export function eventColor(label: string, fallback?: string): string {
  return labelColor(label, fallback);
}

export function eventZones(event: TimelineEvent): string[] {
  const entered = event.entered_zones ?? [];
  if (entered.length > 0) return entered;
  return event.zones ?? [];
}
