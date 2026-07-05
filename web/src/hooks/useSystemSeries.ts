// useSystemSeries keeps a short history of the figures polled for the System
// page, one sample per fresh status answer, for the sparkline charts.
import { useEffect, useRef, useState } from "react";
import { cameraFps, metric, percent } from "../lib/system";
import type { SystemStatus } from "./useSystemStatus";
import type { Overview } from "./useSystemOverview";

export type SystemSample = {
  at: number;
  memPercent: number;
  memUsed: number;
  bufferUsed: number;
  cpu: number | null;
  own: number | null;
  uploadRate: number | null;
  netIn: number | null;
  netOut: number | null;
  diskRead: number | null;
  diskWrite: number | null;
  fps: number | null;
  pendingBytes: number | null;
};

export function buildSample(status: SystemStatus, overview?: Overview, at = Date.now()): SystemSample {
  const self = overview?.nodes?.find((n) => n.self);
  const load = self?.load;
  const pending = status.cameras.reduce((n, c) => n + (c.buffer?.pending_bytes ?? 0), 0);
  return {
    at,
    memPercent: Number(percent(status.memory.used, status.memory.budget).toFixed(2)),
    memUsed: status.memory.used,
    bufferUsed: status.buffer.used,
    cpu: metric(load?.cpu),
    own: metric(load?.own),
    uploadRate: metric(load?.upload),
    netIn: metric(load?.net_in),
    netOut: metric(load?.net_out),
    diskRead: metric(load?.disk_read),
    diskWrite: metric(load?.disk_write),
    fps: cameraFps(status.cameras),
    pendingBytes: status.cameras.length ? pending : null,
  };
}

export function useSystemSeries(status: SystemStatus | undefined, overview: Overview | undefined, max = 60): SystemSample[] {
  const [samples, setSamples] = useState<SystemSample[]>([]);
  const lastStatus = useRef<SystemStatus | undefined>(undefined);
  const latestOverview = useRef<Overview | undefined>(overview);
  latestOverview.current = overview;

  useEffect(() => {
    if (!status || lastStatus.current === status) return;
    lastStatus.current = status;
    const sample = buildSample(status, latestOverview.current);
    setSamples((prev) => [...prev, sample].slice(-max));
  }, [status, max]);

  return samples;
}
