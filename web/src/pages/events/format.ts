// Small display helpers shared by the Events list, cards and detail drawer.

import type { Event } from "../../types";

export const percent = (v: number) => Math.round(v * 100) + "%";

// lasted says how long an event was, in the shortest round terms.
export function lasted(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

export const timeOf = (t: number) =>
  new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const dateOf = (t: number) =>
  new Date(t * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });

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
