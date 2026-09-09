// useSettingsTab keeps the selected Settings view in the URL hash, so
// /aerie/#/settings?tab=memory and /aerie/#/settings?page=users&camera=cam0
// can be linked to. It reads the hash directly so the page also renders
// without a router (as the unit tests do).
import { useCallback, useEffect, useState } from "react";

export const SETTINGS_TABS = ["cameras", "storage", "memory", "features"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const SETTINGS_PAGES = [
  "ui",
  "enrichments",
  "camera-settings",
  "masks-zones",
  "motion-tuner",
  "debug",
  "users",
  "notifications",
  "plus",
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

// Views that show one camera at a time and take ?camera=.
export const CAMERA_PAGES: readonly SettingsPage[] = [
  "camera-settings",
  "masks-zones",
  "motion-tuner",
  "debug",
];

export type SettingsView = SettingsTab | SettingsPage;
export type SettingsLocation = { view: SettingsView; camera?: string };

export const isSettingsTab = (v: string | null | undefined): v is SettingsTab =>
  (SETTINGS_TABS as readonly string[]).includes(v ?? "");
export const isSettingsPage = (v: string | null | undefined): v is SettingsPage =>
  (SETTINGS_PAGES as readonly string[]).includes(v ?? "");
export const isCameraPage = (v: string | null | undefined): v is SettingsPage =>
  (CAMERA_PAGES as readonly string[]).includes(v ?? "");

export function parseSettingsHash(hash: string): SettingsLocation {
  const [path, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);
  const page = params.get("page");
  if (isSettingsPage(page)) {
    const camera = params.get("camera") || undefined;
    return camera ? { view: page, camera } : { view: page };
  }
  const tab = params.get("tab");
  if (isSettingsTab(tab)) return { view: tab };
  // Older links kept only the section as the fragment: #storage, #memory…
  const staticView = path.replace(/^#\/?/, "").replace(/\/$/, "");
  if (isSettingsTab(staticView)) return { view: staticView };
  return { view: "storage" };
}

export function settingsHash(base: string, loc: SettingsLocation): string {
  const path = base.split("?")[0] || "#/settings";
  const params = new URLSearchParams();
  if (isSettingsPage(loc.view)) {
    params.set("page", loc.view);
  } else if (loc.view !== "storage") {
    params.set("tab", loc.view);
  }
  if (loc.camera) params.set("camera", loc.camera);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function useSettingsTab() {
  const [loc, setLoc] = useState<SettingsLocation>(() =>
    parseSettingsHash(typeof window === "undefined" ? "" : window.location.hash),
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setLoc(parseSettingsHash(window.location.hash));
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const apply = useCallback((next: SettingsLocation) => {
    setLoc(next);
    if (typeof window === "undefined" || !window.location.hash.startsWith("#/")) return;
    try {
      const base = window.location.hash.split("?")[0] || "#/settings";
      const hash = settingsHash(base, next);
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
    (view: SettingsView) => {
      const camera = isCameraPage(view) ? loc.camera : undefined;
      apply(camera ? { view, camera } : { view });
    },
    [apply, loc.camera],
  );

  const setCamera = useCallback(
    (camera?: string) => {
      if (!isSettingsPage(loc.view)) return;
      apply(camera ? { view: loc.view, camera } : { view: loc.view });
    },
    [apply, loc.view],
  );

  return {
    view: loc.view,
    tab: isSettingsTab(loc.view) ? loc.view : undefined,
    page: isSettingsPage(loc.view) ? loc.view : undefined,
    camera: loc.camera,
    setView,
    setTab: setView,
    setPage: setView,
    setCamera,
  };
}
