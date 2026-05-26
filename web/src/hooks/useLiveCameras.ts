// useLiveCameras polls the pool's cameras and, while there are any, the mesh
// overview that adds each camera's rate and motion state.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Camera } from "../types";
import { mergeCameras, type Overview, type OverviewCamera } from "../lib/live";
import { usePolling } from "./usePolling";

export function useLiveCameras() {
  const load = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const { data: cameras, error, loading, reload } = usePolling(load, 10000);
  const [overview, setOverview] = useState<OverviewCamera[]>([]);

  const hasCameras = !!cameras && cameras.length > 0;
  useEffect(() => {
    if (!hasCameras) {
      setOverview([]);
      return;
    }
    let here = true;
    const loadOverview = () =>
      api<Overview>("/api/aerie/overview")
        .then((o) => {
          if (here && Array.isArray(o?.cameras)) setOverview(o.cameras);
        })
        .catch(() => {});
    loadOverview();
    const timer = setInterval(loadOverview, 4000);
    return () => {
      here = false;
      clearInterval(timer);
    };
  }, [hasCameras]);

  const live = useMemo(() => (cameras ? mergeCameras(cameras, overview) : undefined), [cameras, overview]);
  return { cameras: live, error, loading, reload };
}
