// useSystemView keeps the selected System section in the URL hash query, so
// /aerie/#/system?view=storage&camera=cam0 can be linked to. It reads the hash
// directly so the page also renders without a router (as the unit tests do).
import { useCallback, useEffect, useState } from "react";

export const SYSTEM_VIEWS = ["overview", "cameras", "mesh", "storage", "logs"] as const;
export type SystemView = (typeof SYSTEM_VIEWS)[number];
export type SystemQuery = { view: SystemView; camera?: string };

export function parseSystemHash(hash: string): SystemQuery {
  const raw = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  const params = new URLSearchParams(raw);
  const wanted = params.get("view");
  const view: SystemView = (SYSTEM_VIEWS as readonly string[]).includes(wanted ?? "") ? (wanted as SystemView) : "overview";
  const camera = params.get("camera") || undefined;
  if (camera && view === "overview") return { view: "cameras", camera };
  return camera ? { view, camera } : { view };
}

export function systemHash(base: string, query: SystemQuery): string {
  const path = base.split("?")[0] || "#/system";
  const params = new URLSearchParams();
  if (query.view !== "overview") params.set("view", query.view);
  if (query.camera) params.set("camera", query.camera);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function useSystemView() {
  const [query, setQuery] = useState<SystemQuery>(() =>
    parseSystemHash(typeof window === "undefined" ? "" : window.location.hash),
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setQuery(parseSystemHash(window.location.hash));
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const apply = useCallback((next: SystemQuery) => {
    setQuery(next);
    if (typeof window === "undefined" || !window.location.hash.startsWith("#/")) return;
    try {
      const base = window.location.hash.split("?")[0] || "#/system";
      const hash = systemHash(base, next);
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}${hash}`,
      );
    } catch {
      // history can be unavailable in sandboxed frames; the view still changes.
    }
  }, []);

  const setView = useCallback(
    (view: SystemView) => {
      const camera = view === "cameras" ? query.camera : undefined;
      apply(camera ? { view, camera } : { view });
    },
    [apply, query.camera],
  );

  const setCamera = useCallback(
    (camera?: string) => {
      if (camera) apply({ view: "cameras", camera });
      else apply({ view: query.view });
    },
    [apply, query.view],
  );

  const toggleCamera = useCallback(
    (camera: string) => {
      if (query.camera === camera) apply({ view: "cameras" });
      else apply({ view: "cameras", camera });
    },
    [apply, query.camera],
  );

  return { view: query.view, camera: query.camera, setView, setCamera, toggleCamera };
}
