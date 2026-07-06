// Pure helpers for the System page: honest numbers, durations and derived lists.
import { isNumber } from "./spark";
import type { CameraStatus } from "../hooks/useSystemStatus";

// The API uses -1 for "not known" (for example CPU on a platform that does not
// report it). known() says whether a number is a real measurement.
export const known = (n: number | null | undefined): n is number => isNumber(n) && n >= 0;
export const metric = (n: number | null | undefined): number | null => (known(n) ? n : null);

export function percent(used?: number, whole?: number): number {
  if (!known(used) || !known(whole) || whole <= 0) return 0;
  return Math.min(100, Math.max(0, (used / whole) * 100));
}

export function formatDuration(seconds?: number | null): string {
  if (!known(seconds ?? undefined)) return "–";
  const s = Math.floor(seconds as number);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

export function formatWhen(iso?: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "never" : d.toLocaleString();
}

export function formatTime(iso?: string | null): string {
  if (!iso) return "–";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "–" : d.toLocaleTimeString(undefined, { hour12: false });
}

export function relativeTime(iso?: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "never";
  const diff = Math.max(0, Math.round((now - t) / 1000));
  if (diff < 5) return "just now";
  if (diff < 60) return `${diff}s ago`;
  const m = Math.floor(diff / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function sumKnown(values: (number | null | undefined)[]): number | null {
  let sum = 0;
  let any = false;
  for (const v of values) {
    if (known(v)) {
      sum += v;
      any = true;
    }
  }
  return any ? sum : null;
}

// storageOldest finds the earliest archived recording across the cameras.
export function storageOldest(cameras?: Record<string, { oldest?: string }> | null): string | undefined {
  let best: string | undefined;
  let bestTime = Infinity;
  for (const use of Object.values(cameras ?? {})) {
    if (!use?.oldest) continue;
    const t = new Date(use.oldest).getTime();
    if (!Number.isNaN(t) && t < bestTime) {
      bestTime = t;
      best = use.oldest;
    }
  }
  return best;
}

export function recordingDaysOf(days?: Record<string, boolean> | null): string[] {
  return Object.keys(days ?? {})
    .filter((d) => days![d])
    .sort();
}

// historyFps turns the server's /api/stats/history samples into per-sample
// camera and detection frames per second.
export function historyFps(
  history?: { cameras?: Record<string, { camera_fps?: number; process_fps?: number }> }[] | null,
): { camera: number[]; detect: number[] } {
  const camera: number[] = [];
  const detect: number[] = [];
  for (const entry of history ?? []) {
    const cams = Object.values(entry?.cameras ?? {});
    camera.push(cams.reduce((n, c) => n + (known(c.camera_fps) ? c.camera_fps! : 0), 0));
    detect.push(cams.reduce((n, c) => n + (known(c.process_fps) ? c.process_fps! : 0), 0));
  }
  return { camera, detect };
}

// cameraFps is the total measured frame rate of cameras streaming here.
export function cameraFps(cameras: CameraStatus[]): number | null {
  const vals = cameras.filter((c) => c.runtime).map((c) => (known(c.runtime!.fps) ? c.runtime!.fps : 0));
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
}

export function stateColor(state?: string): "success" | "error" | "warning" | "default" {
  switch (state) {
    case "streaming":
    case "running":
      return "success";
    case "error":
    case "failed":
    case "crashed":
      return "error";
    case "connecting":
    case "starting":
    case "restarting":
    case "backoff":
      return "warning";
    default:
      return "default";
  }
}

// ownerText says where a camera records: here, on its assigned owner after the
// word "on", or on whichever node reports it active.
export function ownerText(camera: CameraStatus, overview?: { owner?: string; active?: string }): string {
  if (camera.running_here) return "here";
  return camera.owner || overview?.active || "another device";
}
