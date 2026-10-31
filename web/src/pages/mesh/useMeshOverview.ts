// Polls GET /api/aerie/overview and folds each answer into the chart history
// and the short-lived memory of nodes that dropped out.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { usePolling } from "../../hooks/usePolling";
import { emptyTracking, track, type Tracking } from "./tracking";
import type { Overview } from "./types";

export const OVERVIEW_POLL_MS = 2000;

export function useMeshOverview(every = OVERVIEW_POLL_MS) {
  const [tracking, setTracking] = useState<Tracking>(emptyTracking);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const latest = useRef(0);

  // Tracking happens inside the loader so every completed poll adds exactly
  // one sample per node, even when the server repeats the same values.
  const load = useCallback(async () => {
    const id = ++latest.current;
    const overview = await api<Overview>("/api/aerie/overview");
    if (mounted.current && id === latest.current) setTracking((prev) => track(prev, overview, Date.now()));
    return overview;
  }, []);
  // Serial polling keeps at most one overview request in flight and schedules
  // the next poll two seconds after it settles, like the static status bar.
  const { data, error, loading, reloading, reload } = usePolling(load, every, {
    pauseWhenHidden: true,
    serial: true,
  });

  return { overview: data, tracking, error, loading, reloading, reload };
}
