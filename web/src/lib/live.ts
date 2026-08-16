// Helpers shared by the Live page and its camera views.
import { redirectToLogin } from "../api";
import type { Camera } from "../types";

// OverviewCamera is one entry of /api/aerie/overview's cameras.
export type OverviewCamera = {
  name: string;
  owner: string;
  active: string;
  rate: number;
  motion: boolean;
  fps: number;
  error?: string;
  upload: boolean;
  on: boolean;
  memory_bytes: number;
  pending_bytes: number;
  pending_segments: number;
};

export type Overview = { cameras?: OverviewCamera[] };

// LiveCamera is a camera from /api/cameras with its overview figures, when
// the overview could be read. The API names the pending segment count
// pending_segments, which the shared Camera type calls pending_count.
export type LiveCamera = Omit<Camera, "buffer"> & {
  overview?: OverviewCamera;
  buffer?: Camera["buffer"] & { pending_segments?: number };
};

// mergeCameras joins the pool status with the mesh-wide overview by name.
export function mergeCameras(cameras: Camera[], overview?: OverviewCamera[]): LiveCamera[] {
  if (!overview?.length) return cameras;
  const byName = new Map(overview.map((c) => [c.name, c]));
  return cameras.map((c) => ({ ...c, overview: byName.get(c.name) }));
}

export type StreamStatus = "connecting" | "live" | "reconnecting" | "paused" | "error";
export type StreamState = { status: StreamStatus; detail?: string };

export const streamBadge: Record<StreamStatus, string> = {
  connecting: "CONNECTING",
  live: "LIVE",
  reconnecting: "RECONNECTING",
  paused: "PAUSED",
  error: "ERROR",
};

// parseStreamStatus narrows what useMsePlayer reports to the states the UI knows.
export function parseStreamStatus(state: string): StreamStatus {
  return state === "live" || state === "reconnecting" || state === "paused" || state === "error" || state === "connecting"
    ? state
    : "error";
}

export type Notify = (kind: "success" | "error" | "info", text: string) => void;

// snapshotUrl is the newest JPEG this node has for a camera.
export function snapshotUrl(camera: string) {
  return `/api/cameras/${encodeURIComponent(camera)}/latest.jpg`;
}

// snapshotFilename is a safe, sortable name for a camera snapshot.
export function snapshotFilename(camera: string, now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const safe = camera.replace(/[^a-zA-Z0-9_-]+/g, "_");
  return `${safe}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.jpg`;
}

// downloadSnapshot fetches the camera's latest.jpg and saves it as a file. It
// returns the saved name so the page can say what happened.
export async function downloadSnapshot(camera: string): Promise<string> {
  const res = await fetch(snapshotUrl(camera));
  if (res.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  if (!res.ok) {
    throw new Error(res.status === 404 ? "This camera has no picture on this node" : `The snapshot could not be made (${res.status})`);
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const name = snapshotFilename(camera);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL?.(href), 1000);
  return name;
}
