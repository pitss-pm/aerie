// Pure helpers that turn overview numbers into the text the Mesh page shows.
import type { OverviewCamera, OverviewNode } from "./types";

// Video and memory sizes: terabytes, gigabytes, then whole megabytes.
export const size = (b: number) =>
  b >= 1e12 ? (b / 1e12).toFixed(2) + " TB" : b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.round(b / 1e6) + " MB";

// Transfer rates in bytes per second.
export const rate = (b: number) =>
  b >= 1e6 ? (b / 1e6).toFixed(1) + " MB/s" : Math.round(b / 1e3) + " KB/s";

// Durations in seconds, rounded to the unit that reads best.
export const duration = (s: number) =>
  s >= 172800
    ? Math.floor(s / 86400) + " days"
    : s >= 7200
      ? Math.floor(s / 3600) + " hours"
      : s >= 120
        ? Math.floor(s / 60) + " minutes"
        : Math.round(s) + " seconds";

// A round trip time in milliseconds; zero means it has not been measured yet.
export const ms = (v?: number) => (v ? (v < 10 ? v.toFixed(1) : Math.round(v)) + " ms" : "measuring");

// How many routers a heartbeat crossed.
export const hopText = (h?: number) => (h === undefined || h < 0 ? "–" : h === 0 ? "direct" : countOf(h, "hop"));

// "1 hop" / "2 hops", with an optional irregular plural.
export const countOf = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// Shortens a name to about what fits in px at per pixels per character.
export const cut = (s: string, px: number, per = 7.2) => {
  const n = Math.max(3, Math.floor(px / per));
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

// Shortens a string to at most n characters, ending in an ellipsis.
export const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// The last part of an object key, which is the file name.
export const fileName = (key: string) => key.split("/").pop() || key;

// Adds up map values, treating a missing map as empty.
export const sum = (o?: Record<string, number> | null) => Object.values(o || {}).reduce((a, b) => a + b, 0);

// Traffic of a node as [down, up, wholeMachine]. Machines that do not report
// interface counters fall back to what Aerie itself receives and sends.
export function traffic(n: OverviewNode): [number, number, boolean] {
  const l = n.load || {};
  if (typeof l.net_in === "number" && l.net_in >= 0) return [l.net_in, l.net_out ?? 0, true];
  return [sum(l.cameras), l.upload ?? 0, false];
}

// Processor use as [percent, wholeMachine]. Aerie's own share is shown when
// the whole machine's use is unknown, and null when neither is known.
export function processor(n: OverviewNode): [number | null, boolean] {
  const l = n.load || {};
  if (typeof l.cpu === "number" && l.cpu >= 0) return [l.cpu, true];
  if (typeof l.own === "number" && l.own >= 0) return [l.own, false];
  return [null, false];
}

// A battery this low and running down, or a machine this hot, is marked.
export const LOW_BATTERY = 15;
export const HOT = 85;
export const lowBattery = (b: { level: number; charging: boolean }) => !b.charging && b.level <= LOW_BATTERY;

// Whether a temperature was reported: -1 is unknown, and older nodes send none.
export const knownTemp = (t?: number): t is number => typeof t === "number" && t > 0;

export const PLATFORMS: Record<string, string> = {
  android: "Android",
  linux: "Linux",
  darwin: "Mac",
  windows: "Windows",
};

export const platformName = (p?: string) => (p ? PLATFORMS[p] || p : "");

// How long one flow dash cycle takes for a given byte rate. Busier wires run
// faster; 1 is the slowest pace, used for mesh peer links.
export const flowDuration = (moving: number) => Math.max(0.35, Math.min(3, 400000 / Math.max(moving, 100000)));

export type CameraState = {
  kind: "off" | "recording" | "moving" | "error";
  label: string;
};

// Whether a camera is off, recording, moving to its owner, or failing.
export function cameraState(c: OverviewCamera): CameraState {
  if (!c.on) return { kind: "off", label: "Off" };
  if (c.active) {
    if (c.owner && c.owner !== c.active) return { kind: "moving", label: `Moving to ${c.owner}` };
    return { kind: "recording", label: "✓ Recording" };
  }
  return { kind: "error", label: `✕ ${c.error || "Not connected"}` };
}
