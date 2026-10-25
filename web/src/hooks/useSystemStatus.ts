// useSystemStatus polls the node's status and health for the System page.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { usePolling } from "./usePolling";
import type { MeshLink, UploadActive, UploadEvent, UploadQueue } from "./useSystemOverview";

export type Health = { status: string; node: string };

export type MemoryStats = {
  budget: number;
  used: number;
  min: number;
  max: number;
  system_total: number;
  system_available: number;
  source: string;
  pressure: boolean;
  go_heap_in_use: number;
  go_memory_limit: number;
};

export type BufferStats = {
  used: number;
  evicted_from_hot_window: number;
  evicted_before_upload: number;
};

export type UploadStats = {
  sink: string;
  queued: number;
  in_flight: number;
  uploaded: number;
  bytes: number;
  failures: number;
  last_error?: string;
  last_upload?: string;
};

export type ArchiveUse = {
  recordings: number;
  bytes: number;
  oldest?: string;
};

export type ArchiveStats = {
  supported: boolean;
  ready: boolean;
  recordings: number;
  bytes: number;
  cameras?: Record<string, ArchiveUse>;
  quota_total?: number;
  quota_used?: number;
  deleted?: number;
  deleted_bytes?: number;
  last_error?: string;
};

export type RingStatus = {
  camera?: string;
  segments: number;
  memory_bytes: number;
  pending_bytes: number;
  pending_segments: number;
  oldest?: string;
  newest?: string;
  last_data?: string;
  hot_window?: string;
  priority?: number;
  upload?: boolean;
  bytes_in?: number;
  segments_closed?: number;
  segments_dropped?: number;
  bytes_dropped?: number;
  segments_uploaded?: number;
  bytes_uploaded?: number;
};

export type CameraRuntime = {
  state: string;
  source: string;
  since: string;
  restarts: number;
  fps: number;
  last_error?: string;
};

export type CameraStatus = {
  name: string;
  url: string;
  owner?: string;
  running_here: boolean;
  runtime?: CameraRuntime;
  buffer?: RingStatus;
};

export type MemberLoad = {
  cores?: number;
  cpu?: number;
  own?: number;
  net_in?: number;
  net_out?: number;
  disk_read?: number;
  disk_write?: number;
  mem_used?: number;
  pressure?: boolean;
  upload?: number;
  received?: number;
  sent?: number;
  disk_total?: number;
  disk_free?: number;
  clients?: number;
  viewers?: number;
  cameras?: Record<string, number>;
  motion?: string[];
  buffers?: Record<string, { segments: number; bytes: number; pending: number; pending_segments: number }>;
  upload_queues?: UploadQueue[];
  upload_active?: UploadActive[];
  upload_log?: UploadEvent[];
};

export type MeshMember = {
  id: string;
  self?: boolean;
  platform?: string;
  addr?: string;
  api_addr?: string;
  api_port?: number;
  weight?: number;
  pool_version?: number;
  pool_hash?: string;
  draining?: boolean;
  mem_budget?: number;
  active?: string[];
  labels?: string[] | null;
  max_cameras?: number;
  ffmpeg?: boolean;
  battery?: { level: number; charging: boolean };
  load?: MemberLoad;
  links?: Record<string, MeshLink> | null;
  first_seen?: string;
  last_seen?: string;
};

export type MeshStats = { sent: number; received: number; rejected: number };

export type SystemStatus = {
  node: string;
  pool_version: number;
  memory: MemoryStats;
  buffer: BufferStats;
  upload: UploadStats;
  archive: ArchiveStats;
  mesh?: { members: MeshMember[]; stats: MeshStats };
  cameras: CameraStatus[];
};

// useSystemStatus reloads the status and health every `every` milliseconds
// (0 loads once) and keeps when the latest data arrived for "last updated".
export function useSystemStatus(every: number) {
  const [pending, setPending] = useState(0);
  const load = useCallback(async () => {
    setPending((n) => n + 1);
    try {
      const health = api<Health>("/api/health").catch(() => undefined);
      const status = await api<SystemStatus>("/api/aerie/stats");
      return { status, health: await health };
    } finally {
      setPending((n) => n - 1);
    }
  }, []);
  const { data, error, loading, reload } = usePolling(load, every, { serial: true });
  const [updatedAt, setUpdatedAt] = useState<Date>();
  useEffect(() => {
    if (data) setUpdatedAt(new Date());
  }, [data]);
  return { status: data?.status, health: data?.health, updatedAt, error, loading, refreshing: pending > 0, reload };
}
