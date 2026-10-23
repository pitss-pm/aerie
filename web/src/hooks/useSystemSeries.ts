// useSystemSeries keeps a short history of the figures polled for the System
// page, one sample per fresh status answer, for the sparkline charts.
import { useEffect, useRef, useState } from "react";
import { cameraFps, known, metric, percent, sumKnown } from "../lib/system";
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
  netWhole: boolean;
  diskRead: number | null;
  diskWrite: number | null;
  fps: number | null;
  pendingBytes: number | null;
};

// loadFigures takes the overview's load snapshot for one sample. When the
// platform does not measure network counters (net_in is -1) the network series
// falls back to this node's own traffic: its local camera rates in and its own
// upload rate out. Pool-wide overview camera rates include cameras running on
// other mesh nodes, so they are only a last resort when the self load snapshot
// is missing altogether.
function loadFigures(overview?: Overview) {
  const self = overview?.nodes?.find((n) => n.self);
  const load = self?.load ?? undefined;
  const wholeNet = known(load?.net_in);
  const cameraSum = load
    ? sumKnown(Object.values(load.cameras ?? {}))
    : sumKnown((overview?.cameras ?? []).map((c) => c.rate));
  return {
    cpu: metric(load?.cpu),
    own: metric(load?.own),
    uploadRate: metric(load?.upload),
    netIn: wholeNet ? metric(load?.net_in) : cameraSum,
    netOut: wholeNet ? metric(load?.net_out) : metric(load?.upload),
    netWhole: wholeNet,
    diskRead: metric(load?.disk_read),
    diskWrite: metric(load?.disk_write),
  };
}

export function buildSample(status: SystemStatus, overview?: Overview, at = Date.now()): SystemSample {
  const pending = status.cameras.reduce((n, c) => n + (c.buffer?.pending_bytes ?? 0), 0);
  return {
    at,
    memPercent: Number(percent(status.memory.used, status.memory.budget).toFixed(2)),
    memUsed: status.memory.used,
    bufferUsed: status.buffer.used,
    ...loadFigures(overview),
    fps: cameraFps(status.cameras),
    pendingBytes: status.cameras.length ? pending : null,
  };
}

export function useSystemSeries(
  status: SystemStatus | undefined,
  overview: Overview | undefined,
  max = 60,
  overviewError?: string,
): SystemSample[] {
  const [samples, setSamples] = useState<SystemSample[]>([]);
  const lastStatus = useRef<SystemStatus | undefined>(undefined);
  // A failed overview leaves the last answer in the poller; never pair that
  // stale snapshot with a fresh status sample.
  const usableOverview = overviewError ? undefined : overview;
  const latestOverview = useRef<Overview | undefined>(usableOverview);
  latestOverview.current = usableOverview;
  const hadOverview = useRef(false);

  useEffect(() => {
    if (!status || lastStatus.current === status) return;
    lastStatus.current = status;
    const ov = latestOverview.current;
    hadOverview.current = !!ov;
    const sample = buildSample(status, ov);
    setSamples((prev) => [...prev, sample].slice(-max));
  }, [status, max]);

  // If the first overview answer arrives after the first status sample, fill
  // that sample's load figures instead of waiting for the next status poll.
  useEffect(() => {
    if (!status || !usableOverview || lastStatus.current !== status || hadOverview.current) return;
    hadOverview.current = true;
    const figures = loadFigures(usableOverview);
    setSamples((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      return [...prev.slice(0, -1), { ...last, ...figures }];
    });
  }, [status, usableOverview]);

  return samples;
}
