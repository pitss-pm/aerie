// useSystemStatus polls the node's status and health for the System page.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { usePolling } from "./usePolling";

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

export type ArchiveStats = {
  supported: boolean;
  ready: boolean;
  recordings: number;
  bytes: number;
  quota_total?: number;
  quota_used?: number;
  last_error?: string;
};

export type RingStatus = {
  segments: number;
  memory_bytes: number;
  pending_bytes: number;
  pending_segments: number;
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
  mem_used?: number;
  pressure?: boolean;
  clients?: number;
  viewers?: number;
};

export type MeshMember = {
  id: string;
  self?: boolean;
  platform?: string;
  addr?: string;
  weight?: number;
  pool_version?: number;
  draining?: boolean;
  mem_budget?: number;
  active?: string[];
  battery?: { level: number; charging: boolean };
  load?: MemberLoad;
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
  const load = useCallback(async () => {
    const health = api<Health>("/api/health").catch(() => undefined);
    const status = await api<SystemStatus>("/api/aerie/stats");
    return { status, health: await health };
  }, []);
  const { data, error, loading, reload } = usePolling(load, every);
  const [updatedAt, setUpdatedAt] = useState<Date>();
  useEffect(() => {
    if (data) setUpdatedAt(new Date());
  }, [data]);
  return { status: data?.status, health: data?.health, updatedAt, error, loading, reload };
}
