// useDiscovery watches GET /api/aerie/discovery, polling quickly while a scan
// is running and slowly otherwise. Polling pauses when the Cameras tab is not
// visible.

import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "./api";
import type { DiscoveryData } from "./types";

export function useDiscovery(active: boolean) {
  const [data, setData] = useState<DiscoveryData>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await request<DiscoveryData>("/api/aerie/discovery");
      if (alive.current) {
        setData(next);
        setError(undefined);
      }
      return next;
    } catch (e) {
      if (alive.current) setError((e as Error).message);
      return undefined;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  // refresh restarts the poll loop now, so the interval follows the latest
  // scanning state after an action.
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: number | undefined;
    const run = async () => {
      const next = await load();
      if (cancelled) return;
      timer = window.setTimeout(run, next?.scanning ? 2000 : 10000);
    };
    void run();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active, load, tick]);

  return { data, error, loading, load, refresh };
}
