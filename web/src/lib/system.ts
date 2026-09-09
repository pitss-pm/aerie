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

export type CameraState = "off" | "moving" | "recording" | "offline" | "unknown";

// recordingNode says where a camera actually records: here, on the node that
// reports it active, or else on its assigned owner. An assignment to another
// node is only the fallback when no node is active.
export function recordingNode(camera: CameraStatus, overview?: { owner?: string; active?: string }): string {
  if (camera.running_here) return "here";
  return overview?.active || camera.owner || overview?.owner || "another device";
}

// ownerText is kept as the name older callers know for recordingNode.
export function ownerText(camera: CameraStatus, overview?: { owner?: string; active?: string }): string {
  return recordingNode(camera, overview);
}

// cameraState follows the static mesh page: a disabled camera is off, a camera
// active elsewhere while assigned to another node is moving, a camera with an
// active recorder is recording, and a camera expected to run but with no active
// recorder is offline.
export function cameraState(
  camera: CameraStatus,
  overview?: { owner?: string; active?: string; on?: boolean },
): CameraState {
  if (overview?.on === false) return "off";
  if (camera.running_here) return "recording";
  if (!overview) return "unknown";
  if (!overview.active) return "offline";
  const assigned = camera.owner || overview.owner;
  if (assigned && assigned !== overview.active) return "moving";
  return "recording";
}

// cameraHistoryFps pulls one camera's camera and motion FPS out of the server
// stats history, leaving null for samples where the camera is not reported.
export function cameraHistoryFps(
  history:
    | { cameras?: Record<string, { camera_fps?: number; process_fps?: number }> }[]
    | null
    | undefined,
  camera: string,
): { camera: (number | null)[]; motion: (number | null)[] } {
  const fps: (number | null)[] = [];
  const motion: (number | null)[] = [];
  for (const entry of history ?? []) {
    const c = entry?.cameras?.[camera];
    fps.push(c && known(c.camera_fps) ? c.camera_fps : null);
    motion.push(c && known(c.process_fps) ? c.process_fps : null);
  }
  return { camera: fps, motion };
}

// historyTimes turns the server stats history samples into timestamps in
// milliseconds from service.last_updated (seconds), when reported.
export function historyTimes(
  history: { service?: { last_updated?: number } }[] | null | undefined,
): (number | undefined)[] {
  return (history ?? []).map((entry) => {
    const t = entry?.service?.last_updated;
    return known(t) && t! > 0 ? t! * 1000 : undefined;
  });
}
