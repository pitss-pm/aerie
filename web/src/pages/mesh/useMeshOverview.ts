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

  // Tracking happens inside the loader so every completed poll adds exactly
  // one sample per node, even when the server repeats the same values.
  const load = useCallback(async () => {
    const overview = await api<Overview>("/api/aerie/overview");
    if (mounted.current) setTracking((prev) => track(prev, overview, Date.now()));
    return overview;
  }, []);
  const { data, error, loading, reload } = usePolling(load, every);

  return { overview: data, tracking, error, loading, reload };
}
