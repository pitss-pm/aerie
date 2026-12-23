// useSystemOverview polls the node overview: mesh nodes, cameras, storage and uploads.
import { useCallback, useState } from "react";
import { api } from "../api";
import { usePolling } from "./usePolling";

export type MeshLink = {
  rtt: number; // milliseconds
  loss: number; // share of heartbeats lost, 0..1
  hops: number; // routers in between, -1 until known
  seq?: number;
  held?: number;
};

export type UploadQueue = {
  camera: string;
  staged_files?: number;
  staged_segments?: number;
  staged_bytes?: number;
  ready_files?: number;
  ready_segments?: number;
  ready_bytes?: number;
  inflight_files?: number;
  inflight_bytes?: number;
  uploaded?: number;
  uploaded_bytes?: number;
  failures?: number;
  last_upload?: string;
  last_error?: string;
};

export type UploadActive = {
  id: number;
  camera: string;
  key: string;
  start?: string;
  end?: string;
  size: number;
  sent: number;
  attempts: number;
  started?: string;
};

export type UploadEvent = {
  time: string;
  camera: string;
  key: string;
  start?: string;
  end?: string;
  size: number;
  sent: number;
  attempt: number;
  ok: boolean;
  duration: number;
  error?: string;
};

export type NodeLoad = {
  cores?: number;
  cpu?: number;
  own?: number;
  upload?: number;
  received?: number;
  sent?: number;
  mem_used?: number;
  pressure?: boolean;
  net_in?: number;
  net_out?: number;
  disk_total?: number;
  disk_free?: number;
  disk_read?: number;
  disk_write?: number;
  temp?: number; // degrees Celsius; absent or negative if unknown
  clients?: number;
  viewers?: number;
  cameras?: Record<string, number>;
  motion?: string[];
  buffers?: Record<string, { segments: number; bytes: number; pending: number; pending_segments: number }>;
  upload_queues?: UploadQueue[];
  upload_active?: UploadActive[];
  upload_log?: UploadEvent[];
};

export type OverviewNode = {
  id: string;
  self?: boolean;
  addr?: string;
  ui?: string;
  up: number;
  seen: number;
  weight: number;
  max_cameras?: number;
  ffmpeg?: boolean;
  draining?: boolean;
  leader?: boolean;
  labels?: string[] | null;
  platform?: string;
  battery?: { level: number; charging: boolean } | null;
  mem_budget?: number;
  pool_version?: number;
  load?: NodeLoad | null;
  links?: Record<string, MeshLink> | null;
};

export type OverviewCamera = {
  name: string;
  owner?: string;
  active?: string;
  rate: number;
  motion: boolean;
  fps: number;
  error?: string;
  upload: boolean;
  on: boolean;
  memory_bytes: number;
  pending_bytes: number;
  pending_segments: number;
  queue?: UploadQueue;
};

export type OverviewStorage = {
  type: string;
  name: string;
  detail?: string;
  total: number;
  used: number;
  recordings: number;
  bytes: number;
  queued: number;
  failures: number;
  last_upload?: string;
  error?: string;
};

export type OverviewUploads = {
  cameras?: UploadQueue[] | null;
  in_progress?: UploadActive[] | null;
  log?: UploadEvent[] | null;
};

export type OverviewDiscovery = {
  auto: boolean;
  last?: string;
  found: number;
  added: number;
};

export type Overview = {
  node: string;
  mesh: boolean;
  settling: boolean;
  failure_timeout: number;
  nodes: OverviewNode[];
  cameras: OverviewCamera[];
  storage: OverviewStorage;
  uploads: OverviewUploads;
  pool_version: number;
  discovery: OverviewDiscovery;
  network?: OverviewNetwork;
};

export type OverviewNetwork = {
  addresses: { interface: string; ip: string; kind: "lan" | "wifi" | "other" }[];
  clients: number; // devices that used the UI or API just now
  wifi: boolean; // Wi-Fi can be chosen: there is a card and the LAN is connected
};

// useSystemOverview loads the overview once and then every `every`
// milliseconds (5 s while live, 0 to load once).
export function useSystemOverview(every: number) {
  const [pending, setPending] = useState(0);
  const load = useCallback(async () => {
    setPending((n) => n + 1);
    try {
      return await api<Overview>("/api/aerie/overview");
    } finally {
      setPending((n) => n - 1);
    }
  }, []);
  const { data, error, loading, reload } = usePolling(load, every, { serial: true });
  return { overview: data, error, loading, refreshing: pending > 0, reload };
}
