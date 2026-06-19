// useSettings loads GET /api/aerie/settings once and can reload it after a
// save. The last loaded settings are kept if a reload fails.

import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "./api";
import type { SettingsData } from "./types";

export function useSettings() {
  const [data, setData] = useState<SettingsData>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const next = await request<SettingsData>("/api/aerie/settings");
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

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
