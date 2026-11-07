// Small display helpers shared by the Events list, cards, grid and drawer.
// Times and dates follow /api/config ui settings (time format, time zone,
// date and time style); without a config they follow the browser locale.

import dayjs from "dayjs";
import type { Event } from "../../types";

export type UiConfig = {
  date_style?: string;
  time_format?: string;
  time_style?: string;
  timezone?: string;
  unit_system?: string;
};

// Padding around an event's own span for clips, the reference uses 4 seconds.
export const REVIEW_PADDING = 4;

export const percent = (v: number) => Math.round(v * 100) + "%";

// lasted says how long an event was, in the shortest round terms.
export function lasted(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

// uiFromConfig pulls the validated ui section out of /api/config.
export function uiFromConfig(config: unknown): UiConfig {
  const ui = (config as { ui?: Record<string, unknown> } | null | undefined)?.ui;
  if (!ui || typeof ui !== "object") return {};
  const out: UiConfig = {};
  for (const key of ["date_style", "time_format", "time_style", "timezone", "unit_system"] as const) {
    const v = ui[key];
    if (typeof v === "string" && v) out[key] = v;
  }
  return out;
}

// timeZoneFor returns the configured zone if the browser knows it.
export function timeZoneFor(ui: UiConfig = {}): string | undefined {
  const tz = ui.timezone;
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function timeOptions(ui: UiConfig): Intl.DateTimeFormatOptions {
  const style = ui.time_style ?? "medium";
  const opts: Intl.DateTimeFormatOptions =
    style === "short"
      ? { hour: "2-digit", minute: "2-digit" }
      : style === "long"
        ? { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }
        : { hour: "2-digit", minute: "2-digit", second: "2-digit" };
  const tz = timeZoneFor(ui);
  if (tz) opts.timeZone = tz;
  if (ui.time_format === "24hour") {
    opts.hourCycle = "h23";
    delete opts.hour12;
  } else if (ui.time_format === "12hour") {
    opts.hour12 = true;
    delete opts.hourCycle;
  }
  return opts;
}

// timeOf formats a unix second time of day following ui.time_format and
// ui.timezone (browser locale and zone when unset).
export const timeOf = (t: number, ui: UiConfig = {}): string =>
  new Date(t * 1000).toLocaleTimeString([], timeOptions(ui));

function dateOptions(ui: UiConfig): Intl.DateTimeFormatOptions {
  const style = ui.date_style ?? "medium";
  const opts: Intl.DateTimeFormatOptions =
    style === "short"
      ? { year: "numeric", month: "2-digit", day: "2-digit" }
      : style === "long"
        ? { year: "numeric", month: "long", day: "numeric" }
        : { year: "numeric", month: "short", day: "numeric" };
  const tz = timeZoneFor(ui);
  if (tz) opts.timeZone = tz;
  return opts;
}

export const dateOf = (t: number, ui: UiConfig = {}): string =>
  new Date(t * 1000).toLocaleDateString([], dateOptions(ui));

// dateTimeOf is the date and time together, for detail rows and tooltips.
export const dateTimeOf = (t: number, ui: UiConfig = {}): string => `${dateOf(t, ui)} ${timeOf(t, ui)}`;

// dayTitle is the weekday-led label of a calendar day string, following
// ui.date_style for the timeline's day stepper.
export function dayTitle(day: string, ui: UiConfig = {}): string {
  const d = dayjs(day);
  if (ui.date_style === "short") return d.format("ddd, MM/DD/YYYY");
  if (ui.date_style === "long") return d.format("dddd, MMMM D, YYYY");
  return d.format("ddd, MMM D, YYYY");
}

// timeAgo is a short relative age such as "5m ago", for card overlays.
export function timeAgo(t: number, now = Date.now() / 1000, ui: UiConfig = {}): string {
  const d = Math.max(0, now - t);
  if (d < 45) return "just now";
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))}m ago`;
  if (d < 86400) return `${Math.max(1, Math.round(d / 3600))}h ago`;
  if (d < 7 * 86400) return `${Math.max(1, Math.round(d / 86400))}d ago`;
  return dateOf(t, ui);
}

// dayOf formats a unix second time as YYYY-MM-DD in ui.timezone (or local).
export function dayOf(t: number, ui: UiConfig = {}): string {
  const d = new Date(t * 1000);
  const tz = timeZoneFor(ui);
  if (!tz) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// addDays shifts a YYYY-MM-DD date string without time zone drift.
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(Date.UTC(y, (m || 1) - 1, d || 1) + delta * 86400000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

// zonedMidnight finds the unix second at which day starts in tz.
function zonedMidnight(day: string, tz: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const want = Date.UTC(y, m - 1, d, 0, 0, 0);
  let guess = want;
  for (let i = 0; i < 4; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const seen = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    const diff = seen - want;
    if (diff === 0) break;
    guess -= diff;
  }
  return Math.floor(guess / 1000);
}

// dayBounds gives [midnight, 23:59:59] of a calendar day in ui.timezone.
export function dayBoundsFor(day: string, ui: UiConfig = {}): { after: number; before: number } {
  const tz = timeZoneFor(ui);
  if (!tz) {
    const [y, m, d] = day.split("-").map(Number);
    const start = Math.floor(new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime() / 1000);
    const next = Math.floor(new Date(y, (m || 1) - 1, (d || 1) + 1, 0, 0, 0, 0).getTime() / 1000);
    return { after: start, before: next - 1 };
  }
  const start = zonedMidnight(day, tz);
  const next = zonedMidnight(addDays(day, 1), tz);
  return { after: start, before: next - 1 };
}

// dayRangeLabel is a short description of the filtered days, for the calendar
// button: a single day, a span of days, or the time range when it has hours.
export function dayRangeLabel(filters: { after?: number; before?: number }, ui: UiConfig = {}): string {
  if (filters.after === undefined && filters.before === undefined) return "All time";
  if (filters.after !== undefined && filters.before !== undefined) {
    const a = dayBoundsFor(dayOf(filters.after, ui), ui);
    const b = dayBoundsFor(dayOf(filters.before, ui), ui);
    if (filters.after === a.after && filters.before === b.before) {
      const from = dayOf(filters.after, ui);
      const to = dayOf(filters.before, ui);
      if (from === to) return from;
      return `${from} – ${to}`;
    }
  }
  const from = filters.after !== undefined ? dateOf(filters.after, ui) + " " + timeOf(filters.after, ui) : "…";
  const to = filters.before !== undefined ? dateOf(filters.before, ui) + " " + timeOf(filters.before, ui) : "…";
  return `${from} – ${to}`;
}

// vodUrl is the seekable HLS playlist of the recordings around an event.
export function clipVodUrl(
  event: Pick<Event, "camera" | "start_time" | "end_time">,
  now = Date.now() / 1000,
): string {
  const from = Math.max(0, event.start_time - REVIEW_PADDING);
  const to = Math.max(from + 1, (event.end_time ?? now) + REVIEW_PADDING);
  return `/vod/${encodeURIComponent(event.camera)}/start/${from.toFixed(3)}/end/${to.toFixed(3)}/index.m3u8`;
}

// playbackLink is the hash route that opens Playback at an event's start.
// The day is taken from the padded `at`, like Review's link, so an event in
// the first seconds after midnight stays on the calendar day Playback asks for.
export function playbackLink(
  event: Pick<Event, "camera" | "start_time">,
  ui: UiConfig = {},
): string {
  const day = dayOf(event.start_time, ui);
  // Keep the jump inside the configured day so Playback's day guard accepts
  // it even for events in the first seconds after midnight.
  const dayStart = dayBoundsFor(day, ui).after;
  const at = Math.max(0, dayStart, Math.floor(event.start_time - REVIEW_PADDING));
  const q = new URLSearchParams({ camera: event.camera, day, at: String(at) });
  return `#/playback?${q.toString()}`;
}

// durationOf returns the length of a finished event, or undefined while it is
// still going.
export function durationOf(event: Pick<Event, "start_time" | "end_time">): number | undefined {
  if (event.end_time === null || event.end_time === undefined) return undefined;
  return Math.max(0, event.end_time - event.start_time);
}

export const durationText = (event: Pick<Event, "start_time" | "end_time">) => {
  const d = durationOf(event);
  return d === undefined ? "ongoing" : lasted(d);
};
