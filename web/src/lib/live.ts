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
  persons?: number; // people in view, by the object detector
  known?: string[]; // tags of the identified people among them
  fps: number;
  error?: string;
  upload: boolean;
  on: boolean;
  memory_bytes: number;
  pending_bytes: number;
  pending_segments: number;
};

export type CameraGroups = Record<string, string[]>;

export type Overview = { cameras?: OverviewCamera[]; groups?: CameraGroups | null };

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

export type CameraSection = { name: string; cameras: LiveCamera[]; persons: number; atLeast: boolean };

// peopleAcross counts the people in view of several cameras without counting
// anyone twice. A node tags the people it can tell apart: a tag starting with
// "~" comes from appearance and means something only on that node, any other
// stands for a name. The answer is the fewest people there can be: the most on
// one camera, the distinct names, or the distinct people of one node. atLeast
// says there may be more.
export function peopleAcross(cameras: LiveCamera[]): { persons: number; atLeast: boolean } {
  const tags = new Set<string>();
  const byNode = new Map<string, Set<string>>();
  let most = 0;
  let unidentified = 0;
  for (const c of cameras) {
    const known = c.overview?.known ?? [];
    const seen = c.overview?.persons ?? 0;
    most = Math.max(most, seen);
    unidentified += Math.max(0, seen - known.length);
    const node = byNode.get(c.overview?.active ?? "") ?? new Set<string>();
    byNode.set(c.overview?.active ?? "", node);
    for (const t of known) {
      tags.add(t);
      node.add(t);
    }
  }
  const named = [...tags].filter((t) => !t.startsWith("~")).length;
  const persons = Math.max(most, named, ...[...byNode.values()].map((s) => s.size));
  return { persons, atLeast: tags.size + unidentified > persons && (unidentified > 0 || byNode.size > 1) };
}

// groupCameras splits the wall by camera group, in name order, with cameras in
// no group last. A camera in several groups is listed in each, and a group with
// nothing to show is left out. Without any group there is nothing to split:
// the answer is empty.
export function groupCameras(cameras: LiveCamera[], groups: CameraGroups): CameraSection[] {
  const names = Object.keys(groups).sort((a, b) => a.localeCompare(b));
  const section = (name: string, members: LiveCamera[]): CameraSection => ({
    name,
    cameras: members,
    ...peopleAcross(members),
  });
  const grouped = new Set(names.flatMap((n) => groups[n] ?? []));
  const sections = names.map((n) => section(n, cameras.filter((c) => groups[n]?.includes(c.name))));
  if (!cameras.some((c) => grouped.has(c.name))) return [];
  sections.push(section("Ungrouped", cameras.filter((c) => !grouped.has(c.name))));
  return sections.filter((s) => s.cameras.length > 0);
}

// prettyCameraName turns API names like cpplus_55 or front_yard into display
// names: "Cpplus 55", "Front Yard". API paths, websocket sources and snapshot
// filenames keep the raw name.
export function prettyCameraName(name: string): string {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  if (words.length === 0) return name;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export type TileState = "live" | "connecting" | "error" | "disabled" | "elsewhere" | "unassigned";

// whereActive is the node that is actually recording the camera, as reported
// by the overview ("who does"). It is empty until the overview says so.
export function whereActive(c: LiveCamera): string {
  return c.overview?.active?.trim() || "";
}

// whereAssigned is the node the camera is assigned to ("who should"), from
// the overview when available and the pool otherwise. It says nothing about
// whether that node is recording the camera right now.
export function whereAssigned(c: LiveCamera): string {
  return (c.overview?.owner || c.owner || "").trim();
}

// tileState says what kind of tile a camera needs. A camera turned off in the
// pool is disabled even if its status still mentions a node; a camera that
// runs here can be live, connecting or in error; one that is assigned or
// recorded elsewhere is elsewhere, and anything else is unassigned.
export function tileState(c: LiveCamera): TileState {
  if (c.overview?.on === false) return "disabled";
  if (c.running_here) {
    const state = c.runtime?.state;
    if (state === "error") return "error";
    if (state === "streaming") return "live";
    return "connecting";
  }
  if (whereActive(c) || whereAssigned(c)) return "elsewhere";
  return "unassigned";
}

// playableHere is true for tiles that can show a live stream on this node.
export function playableHere(c: LiveCamera): boolean {
  const s = tileState(c);
  return s === "live" || s === "connecting" || s === "error";
}

// elsewhereNode is the node that records a camera which is not on this one.
// Prefer whereActive(): the assignment (owner) is not proof of recording.
export function elsewhereNode(c: LiveCamera): string {
  return whereActive(c) || whereAssigned(c) || "another node";
}

// liveCameraHref is the address of the expanded view of a camera.
export function liveCameraHref(camera: string, base?: string): string {
  const where =
    base ??
    (typeof location === "undefined" ? "/" : `${location.pathname}${location.search}`);
  return `${where}#/?camera=${encodeURIComponent(camera)}`;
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

// StreamStats is what the stream-stats overlay shows: bytes per second from
// the websocket and frame counts from the video element's playback quality.
export type StreamStats = {
  streamType: string;
  bandwidth: number;
  totalBytes: number;
  totalFrames: number;
  droppedFrames: number;
  decodedFrames: number;
  droppedFrameRate: number;
  latency: number;
  width: number;
  height: number;
};

// supportsAudio answers whether the camera's stream advertises an audio
// track. Aerie's MSE streams are video only; the answer is cached per camera
// and any error (404, 501, a non-JSON reply) means no audio.
export type Go2rtcStream = {
  producers?: Array<{ medias?: string[] }>;
  consumers?: Array<{ medias?: string[] }>;
};

export function streamHasAudio(stream: unknown): boolean {
  if (!stream || typeof stream !== "object") return false;
  const s = stream as Go2rtcStream;
  const groups = [...(Array.isArray(s.producers) ? s.producers : []), ...(Array.isArray(s.consumers) ? s.consumers : [])];
  return groups.some((g) => Array.isArray(g?.medias) && g.medias.some((m) => typeof m === "string" && /(^|,)\s*audio\b/i.test(m)));
}

const audioCache = new Map<string, Promise<boolean>>();

export function supportsAudio(camera: string): Promise<boolean> {
  const cached = audioCache.get(camera);
  if (cached) return cached;
  const answer = (async () => {
    try {
      const res = await fetch(`/api/go2rtc/streams/${encodeURIComponent(camera)}`);
      if (!res || !res.ok) return false;
      const body = await res.json().catch(() => null);
      return streamHasAudio(body);
    } catch {
      return false;
    }
  })();
  audioCache.set(camera, answer);
  return answer;
}

// clearAudioCache forgets cached stream metadata (used by tests).
export function clearAudioCache() {
  audioCache.clear();
}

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
