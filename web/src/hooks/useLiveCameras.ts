// useLiveCameras polls the pool's cameras and, while there are any, the mesh
// overview that adds each camera's rate and motion state. Polling pauses in
// hidden tabs and resumes at once when the tab is shown again; refresh
// revalidates both lists together.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Camera } from "../types";
import { mergeCameras, type CameraGroups, type Overview, type OverviewCamera } from "../lib/live";
import { useDocumentVisible } from "./useVisibility";

const CAMERAS_EVERY = 10000;
const OVERVIEW_EVERY = 4000;

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function useLiveCameras() {
  const visible = useDocumentVisible();
  const [cameras, setCameras] = useState<Camera[]>();
  const [overview, setOverview] = useState<OverviewCamera[]>([]);
  // Kept through a failed poll, so that the wall does not reshuffle.
  const [groups, setGroups] = useState<CameraGroups>({});
  const [error, setError] = useState<string>();
  const [overviewError, setOverviewError] = useState<string>();
  const [overviewReady, setOverviewReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  const camerasSeq = useRef(0);
  const overviewSeq = useRef(0);
  const hasCameras = !!cameras && cameras.length > 0;
  const hasCamerasRef = useRef(hasCameras);
  hasCamerasRef.current = hasCameras;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fetchCameras = useCallback(async () => {
    const seq = ++camerasSeq.current;
    try {
      const data = await api<Camera[]>("/api/cameras");
      if (!alive.current || seq !== camerasSeq.current) return;
      setCameras(Array.isArray(data) ? data : []);
      setError(undefined);
    } catch (e) {
      if (!alive.current || seq !== camerasSeq.current) return;
      setError(messageOf(e, "The cameras cannot be read"));
    }
  }, []);

  const fetchOverview = useCallback(async () => {
    if (!hasCamerasRef.current) return;
    const seq = ++overviewSeq.current;
    try {
      const data = await api<Overview>("/api/aerie/overview");
      if (!alive.current || seq !== overviewSeq.current) return;
      if (Array.isArray(data?.cameras)) setOverview(data.cameras);
      setGroups(data?.groups ?? {});
      setOverviewError(undefined);
      setOverviewReady(true);
    } catch (e) {
      if (!alive.current || seq !== overviewSeq.current) return;
      // The overview is gone: show dashes instead of stale figures and let
      // the page explain that status is unavailable.
      setOverview([]);
      setOverviewError(messageOf(e, "Camera status is unavailable"));
      setOverviewReady(true);
    }
  }, []);

  // Cameras: poll while the tab is visible, and refresh right away when it
  // becomes visible again.
  useEffect(() => {
    if (!visible) return;
    void fetchCameras();
    const timer = setInterval(() => void fetchCameras(), CAMERAS_EVERY);
    return () => clearInterval(timer);
  }, [fetchCameras, visible]);

  // Overview: only when there is something to describe, and only while the
  // tab is visible.
  useEffect(() => {
    if (!hasCameras) {
      setOverview([]);
      setOverviewError(undefined);
      setOverviewReady(false);
      return;
    }
    if (!visible) return;
    void fetchOverview();
    const timer = setInterval(() => void fetchOverview(), OVERVIEW_EVERY);
    return () => clearInterval(timer);
  }, [fetchOverview, hasCameras, visible]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchCameras(), fetchOverview()]);
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [fetchCameras, fetchOverview]);

  const live = useMemo(() => (cameras ? mergeCameras(cameras, overview) : undefined), [cameras, overview]);
  return { cameras: live, groups, error, overviewError, overviewReady, loading: refreshing, refresh, reload: refresh };
}
