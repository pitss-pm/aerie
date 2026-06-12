// useRetention loads GET /api/aerie/retention. A 503 means the archive is
// still listing recordings, so it retries in a few seconds.

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, request } from "./api";
import type { RetentionData } from "./types";

export function useRetention() {
  const [data, setData] = useState<RetentionData>();
  const [error, setError] = useState<ApiError>();
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current !== undefined) clearTimeout(timer.current);
    };
  }, []);

  const reload = useCallback(async () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    try {
      const next = await request<RetentionData>("/api/aerie/retention");
      if (alive.current) {
        setData(next);
        setError(undefined);
      }
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError((e as Error).message, 0);
      if (alive.current) {
        setData(undefined);
        setError(err);
        if (err.status === 503) timer.current = window.setTimeout(() => void reload(), 3000);
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
