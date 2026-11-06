// useSettingsTab keeps the selected Settings view in the URL hash, so
// /aerie/#/settings?tab=memory and /aerie/#/settings?page=users&camera=cam0
// can be linked to. Inside the app the router location is the source of truth
// (Settings.tsx wraps useHashSettingsNav and useLocation in one adapter); the
// hash-listening helpers here are also used without a router in unit tests.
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

export const sameSettingsLocation = (a: SettingsLocation, b: SettingsLocation): boolean =>
  a.view === b.view && (a.camera ?? undefined) === (b.camera ?? undefined);

function locationFromQuery(query: string): SettingsLocation | undefined {
  if (!query) return undefined;
  const params = new URLSearchParams(query);
  const page = params.get("page");
  if (isSettingsPage(page)) {
    const camera = params.get("camera") || undefined;
    return camera ? { view: page, camera } : { view: page };
  }
  const tab = params.get("tab");
  if (isSettingsTab(tab)) return { view: tab };
  return undefined;
}

// settingsTabFromHash recognises the older links that kept only the section as
// a fragment: #memory and #/settings#features. The React router handles
// #/memory itself with redirect routes; this also normalises the trailing
// form once Settings has mounted.
export function settingsTabFromHash(hash: string): SettingsTab | undefined {
  if (!hash) return undefined;
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return undefined;
  const parts = raw.split("#");
  if (parts.length > 1) {
    const trailing = parts[parts.length - 1].replace(/\/+$/, "");
    return isSettingsTab(trailing) ? trailing : undefined;
  }
  if (!raw.startsWith("/") && isSettingsTab(raw)) return raw;
  return undefined;
}

export function parseSettingsHash(hash: string): SettingsLocation {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const parts = raw.split("#");
  const beforeFragment = parts[0];
  const q = beforeFragment.indexOf("?");
  const path = q >= 0 ? beforeFragment.slice(0, q) : beforeFragment;
  const query = q >= 0 ? beforeFragment.slice(q + 1) : "";
  const fromQuery = locationFromQuery(query);
  if (fromQuery) return fromQuery;
  // Older links kept only the section as the fragment: #storage, #memory,
  // #/settings#memory…
  const trailing = parts.length > 1 ? parts[parts.length - 1].replace(/\/+$/, "") : "";
  if (isSettingsTab(trailing)) return { view: trailing };
  if (isSettingsTab(raw)) return { view: raw };
  const cleaned = path.replace(/^\/+|\/+$/g, "");
  if (isSettingsTab(cleaned)) return { view: cleaned };
  return { view: "storage" };
}

// parseSettingsLocation reads a React Router location for Settings. A trailing
// static fragment (#/settings#memory) arrives in hash while the path is
// /settings.
export function parseSettingsLocation(pathname: string, search: string, hash: string): SettingsLocation {
  const segment = pathname.replace(/^\/+|\/+$/g, "");
  if (segment === "settings" || segment === "") {
    const fromQuery = locationFromQuery(search.replace(/^\?/, ""));
    if (fromQuery) return fromQuery;
    const trailing = hash.replace(/^#/, "").replace(/\/+$/, "");
    if (isSettingsTab(trailing)) return { view: trailing };
    return { view: "storage" };
  }
  if (isSettingsTab(segment)) return { view: segment };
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

function hashBase(hash: string): string {
  let route = hash.startsWith("#/") ? hash : "#/settings";
  const fragAt = route.indexOf("#", 1);
  if (fragAt >= 0) route = route.slice(0, fragAt);
  return route.split("?")[0] || "#/settings";
}

// SettingsNavAdapter is what Settings.tsx renders with: the location the URL
// currently names, whether it is a static form that should be normalised, and
// a replace that writes the canonical hash.
export type SettingsNavAdapter = {
  location: SettingsLocation;
  staticView: boolean;
  replace: (next: SettingsLocation) => void;
};

function readHashNav(): { location: SettingsLocation; staticView: boolean } {
  const hash = typeof window === "undefined" ? "" : window.location.hash;
  return { location: parseSettingsHash(hash), staticView: settingsTabFromHash(hash) !== undefined };
}

// useHashSettingsNav is the router-less adapter used by unit tests and any
// consumer that renders Settings without a router.
export function useHashSettingsNav(): SettingsNavAdapter {
  const [state, setState] = useState(readHashNav);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setState(readHashNav());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const replace = useCallback((next: SettingsLocation) => {
    setState({ location: next, staticView: false });
    if (typeof window === "undefined") return;
    const hash = settingsHash(hashBase(window.location.hash), next);
    try {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}${hash}`,
      );
    } catch {
      // history can be unavailable in sandboxed frames; the view still changes.
    }
  }, []);

  return { ...state, replace };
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
      const hash = settingsHash(hashBase(window.location.hash), next);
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
