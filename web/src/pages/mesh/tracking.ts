// What the Mesh page remembers between polls and how overview data becomes
// table rows and summary numbers. Everything here is pure.
import { cameraState, countOf, duration, fileName, hopText, ms, rate, size, traffic, processor, truncate, type CameraState } from "./format";
import type { LostNode, Overview, OverviewCamera, OverviewNode, UploadActivity, UploadQueue } from "./types";

export type Sample = { at: number; cpu: number | null; in: number; out: number };

export const HISTORY_LIMIT = 150;
export const LOST_TTL_MS = 120_000;

// known is the last live node list, gone holds nodes that dropped out and
// history holds the last samples of every node's processor and network use.
export type Tracking = {
  known: Map<string, OverviewNode>;
  gone: Map<string, LostNode>;
  history: Map<string, Sample[]>;
};

export function emptyTracking(): Tracking {
  return { known: new Map(), gone: new Map(), history: new Map() };
}

// track folds one overview poll into the tracking state: nodes that vanished
// are kept for two minutes, and each live node gets one more chart sample.
export function track(state: Tracking, o: Overview, now: number): Tracking {
  const live = new Set(o.nodes.map((n) => n.id));
  const gone = new Map(state.gone);
  for (const [id, n] of state.known) {
    if (!live.has(id) && !gone.has(id)) gone.set(id, { ...n, lost: now });
  }
  for (const [id, n] of gone) {
    if (live.has(id) || now - n.lost > LOST_TTL_MS) gone.delete(id);
  }
  const history = new Map(state.history);
  for (const n of o.nodes) {
    const prev = history.get(n.id) ?? [];
    const [down, up] = traffic(n);
    const next = [...prev, { at: now, cpu: processor(n)[0], in: down, out: up }];
    if (next.length > HISTORY_LIMIT) next.splice(0, next.length - HISTORY_LIMIT);
    history.set(n.id, next);
  }
  return { known: new Map(o.nodes.map((n) => [n.id, n])), gone, history };
}

export type Summary = {
  devices: number;
  live: number;
  want: number;
  videoRate: number;
  uploadRate: number;
  storageName: string;
};

export function summarize(o: Overview): Summary {
  return {
    devices: o.nodes.length,
    live: o.cameras.filter((c) => c.active).length,
    want: o.cameras.filter((c) => c.on).length,
    videoRate: o.cameras.reduce((a, c) => a + (c.rate || 0), 0),
    uploadRate: o.nodes.reduce((a, n) => a + ((n.load || {}).upload || 0), 0),
    storageName: o.storage.name,
  };
}

export type LinkRow = {
  key: string;
  by: string;
  about: string;
  latency: string;
  hops: string;
  loss: number;
  lossText: string;
  warn: boolean;
};

// linkRows lists every heartbeat link each node measured to another node.
export function linkRows(nodes: OverviewNode[]): LinkRow[] {
  return nodes.flatMap((n) =>
    Object.entries(n.links || {}).map(([id, l]) => ({
      key: `${n.id}->${id}`,
      by: n.id,
      about: id,
      latency: ms(l.rtt),
      hops: hopText(l.hops),
      loss: l.loss,
      lossText: `${(l.loss * 100).toFixed(0)}%`,
      warn: l.loss > 0.1,
    })),
  );
}

export type CameraRow = {
  key: string;
  name: string;
  recordedBy: string;
  video: string;
  memory: string;
  queue: string;
  motion: string;
  state: CameraState;
};

// cameraRows is the Cameras table: one row per camera in the pool.
export function cameraRows(o: Overview): CameraRow[] {
  return o.cameras.map((c) => {
    const q: Partial<UploadQueue> = c.queue || {};
    const queued = q.ready_files || q.inflight_files || q.staged_files;
    return {
      key: c.name,
      name: c.name,
      recordedBy: c.active || c.owner || "–",
      video: c.active ? rate(c.rate) : "–",
      memory: c.memory_bytes ? size(c.memory_bytes) + (c.pending_bytes ? ` (${size(c.pending_bytes)} to upload)` : "") : "–",
      queue: queued
        ? `${countOf(q.ready_files || 0, "file")} ready, ${countOf(q.inflight_files || 0, "sending")}, ${countOf(q.staged_files || 0, "staged")}${q.failures ? `, ${countOf(q.failures, "failure")}` : ""}`
        : "–",
      motion: c.motion ? "Now" : "–",
      state: cameraState(c),
    };
  });
}

export type QueueRow = {
  key: string;
  device: string;
  camera: string;
  memory: string;
  waiting: string;
  ready: string;
  sending: string;
  uploaded: string;
  failures: string;
  failureWarn: boolean;
};

// queueRows lists, per device and camera, what is in memory and what is left
// to upload. Cameras with either a buffer or an upload queue appear.
export function queueRows(nodes: OverviewNode[]): QueueRow[] {
  const rows: QueueRow[] = [];
  for (const n of nodes) {
    const l = n.load || {};
    const bufs = l.buffers || {};
    const queues = new Map((l.upload_queues || []).map((q) => [q.camera, q]));
    const cameras = [...new Set([...Object.keys(bufs), ...queues.keys()])].sort();
    for (const cam of cameras) {
      const b = bufs[cam] || {};
      const q: Partial<UploadQueue> = queues.get(cam) || {};
      rows.push({
        key: `${n.id}/${cam}`,
        device: n.id,
        camera: cam,
        memory: b.bytes ? size(b.bytes) : "–",
        waiting: b.pending ? `${size(b.pending)}${b.pending_segments ? ` (${countOf(b.pending_segments, "recording")})` : ""}` : "–",
        ready: q.ready_bytes ? size(q.ready_bytes) : "–",
        sending: q.inflight_files ? countOf(q.inflight_files, "file") : "–",
        uploaded: q.uploaded_bytes ? size(q.uploaded_bytes) : "–",
        failures: q.failures ? countOf(q.failures, "failure") : "–",
        failureWarn: !!q.failures,
      });
    }
  }
  return rows;
}

export type UploadRow = {
  key: string;
  camera: string;
  file: string;
  fullKey: string;
  sent: string;
  started: number;
  attempts: number;
};

// uploadRows is the Uploads in progress table.
export function uploadRows(uploads?: UploadActivity | null): UploadRow[] {
  return (uploads?.in_progress ?? []).map((a, i) => ({
    key: `${a.id ?? a.key}-${i}`,
    camera: a.camera,
    file: truncate(fileName(a.key), 34),
    fullKey: a.key,
    sent: `${size(a.sent)} of ${size(a.size)}`,
    started: Date.parse(a.started),
    attempts: a.attempts,
  }));
}

export type LogRow = {
  key: string;
  time: number;
  when: string;
  camera: string;
  file: string;
  fullKey: string;
  ok: boolean;
  result: string;
  size: string;
  took: string;
};

// logRows is the Upload log table, newest entry first as the API sends it.
export function logRows(uploads?: UploadActivity | null): LogRow[] {
  return (uploads?.log ?? []).map((e, i) => {
    const time = Date.parse(e.time);
    return {
      key: `${e.time}-${e.key}-${i}`,
      time,
      when: Number.isFinite(time) ? new Date(time).toLocaleTimeString() : "–",
      camera: e.camera,
      file: truncate(fileName(e.key), 30),
      fullKey: e.key,
      ok: e.ok,
      result: e.ok ? "✓ Sent" : `✕ ${e.error || "Failed"}`,
      size: size(e.size),
      took: `${(e.duration || 0).toFixed(2)} s`,
    };
  });
}

// elapsedText says how long ago an upload started.
export function elapsedText(started: number, now: number): string {
  if (!Number.isFinite(started)) return "–";
  return duration(Math.max(0, now - started) / 1000) + " ago";
}

// nodeConnections counts what a node is connected to: its streams, mesh
// links, API clients and live viewers.
export function nodeConnections(n: OverviewNode, streams: number): { open: number; detail: string } {
  const links = Object.keys(n.links || {}).length;
  const l = n.load || {};
  const clients = l.clients || 0;
  const viewers = l.viewers || 0;
  const open = streams + links + clients + viewers;
  const parts: [number, string, string?][] = [
    [streams, "camera"],
    [links, "device"],
    [clients, "browser or app", "browsers or apps"],
    [viewers, "live view"],
  ];
  const detail = parts
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => countOf(count, one, many))
    .join(", ");
  return { open, detail };
}

// queuedUploadBytes is everything a node holds ready or staged for upload.
export function queuedUploadBytes(n: OverviewNode): { bytes: number; active: number } {
  const l = n.load || {};
  const queues = l.upload_queues || [];
  const bytes = queues.reduce((a, q) => a + (q.ready_bytes || 0) + (q.staged_bytes || 0), 0);
  return { bytes, active: (l.upload_active || []).length };
}

// streamsOn lists the enabled cameras a node is actively recording.
export function streamsOn(cameras: OverviewCamera[], nodeId: string): OverviewCamera[] {
  return cameras.filter((c) => c.active === nodeId);
}
