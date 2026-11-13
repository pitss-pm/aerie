import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  settingsTabFromHash,
  parseSettingsHash,
  parseSettingsLocation,
  settingsHash,
  useSettingsTab,
  type SettingsTab,
} from "./useSettingsTab";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("parseSettingsHash", () => {
  it("defaults to storage and reads tab deep links", () => {
    expect(parseSettingsHash("")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#/settings")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#/settings?tab=storage")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#/settings?tab=memory")).toEqual({ view: "memory" });
    expect(parseSettingsHash("#/settings?tab=features")).toEqual({ view: "features" });
    expect(parseSettingsHash("#/settings?tab=cameras")).toEqual({ view: "cameras" });
  });

  it("reads static section fragments and falls back on unknown tabs", () => {
    expect(parseSettingsHash("#cameras")).toEqual({ view: "cameras" });
    expect(parseSettingsHash("#storage")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#memory")).toEqual({ view: "memory" });
    expect(parseSettingsHash("#features")).toEqual({ view: "features" });
    expect(parseSettingsHash("#/settings?tab=bogus")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#/settings?tab=storage")).toEqual({ view: "storage" });
  });

  it("reads page and camera deep links", () => {
    expect(parseSettingsHash("#/settings?page=ui")).toEqual({ view: "ui" });
    expect(parseSettingsHash("#/settings?page=users")).toEqual({ view: "users" });
    expect(parseSettingsHash("#/settings?page=camera-settings&camera=cam0")).toEqual({
      view: "camera-settings",
      camera: "cam0",
    });
    expect(parseSettingsHash("#/settings?page=bogus")).toEqual({ view: "storage" });
  });

  it("reads static trailing fragments on the settings route and static tab paths", () => {
    expect(parseSettingsHash("#/settings#memory")).toEqual({ view: "memory" });
    expect(parseSettingsHash("#/settings#features")).toEqual({ view: "features" });
    expect(parseSettingsHash("#/settings#storage")).toEqual({ view: "storage" });
    expect(parseSettingsHash("#/memory")).toEqual({ view: "memory" });
    expect(parseSettingsLocation("/settings", "", "#features")).toEqual({ view: "features" });
    expect(parseSettingsLocation("/settings", "?tab=memory", "")).toEqual({ view: "memory" });
    expect(parseSettingsLocation("/settings", "?page=debug&camera=cam0", "")).toEqual({
      view: "debug",
      camera: "cam0",
    });
    expect(settingsTabFromHash("#memory")).toBe("memory");
    expect(settingsTabFromHash("#/settings#features")).toBe("features");
    expect(settingsTabFromHash("#/settings?tab=memory")).toBeUndefined();
  });
});

describe("settingsHash", () => {
  it("serialises only non-default values", () => {
    expect(settingsHash("#/settings", { view: "storage" })).toBe("#/settings");
    expect(settingsHash("#/settings?old=1", { view: "memory" })).toBe("#/settings?tab=memory");
    expect(settingsHash("#/settings?old=1", { view: "features" })).toBe("#/settings?tab=features");
    expect(settingsHash("#/settings", { view: "users" })).toBe("#/settings?page=users");
    expect(settingsHash("#/settings", { view: "camera-settings", camera: "cam0" })).toBe(
      "#/settings?page=camera-settings&camera=cam0",
    );
  });
});

describe("useSettingsTab", () => {
  it("reads a deep link and keeps the URL hash in step with the selected view", () => {
    window.history.replaceState(null, "", "/aerie/#/settings?tab=memory");
    const { result } = renderHook(() => useSettingsTab());
    expect(result.current.view).toBe("memory");
    expect(result.current.tab).toBe("memory");

    act(() => result.current.setTab("features"));
    expect(result.current.view).toBe("features");
    expect(window.location.hash).toBe("#/settings?tab=features");

    act(() => result.current.setTab("storage" as SettingsTab));
    expect(result.current.view).toBe("storage");
    expect(window.location.hash).toBe("#/settings");

    act(() => result.current.setPage("users"));
    expect(result.current.view).toBe("users");
    expect(result.current.page).toBe("users");
    expect(window.location.hash).toBe("#/settings?page=users");

    act(() => result.current.setPage("camera-settings"));
    expect(window.location.hash).toBe("#/settings?page=camera-settings");
    act(() => result.current.setCamera("cam0"));
    expect(result.current.camera).toBe("cam0");
    expect(window.location.hash).toBe("#/settings?page=camera-settings&camera=cam0");

    // The camera follows between camera-scoped pages and is dropped elsewhere.
    act(() => result.current.setPage("masks-zones"));
    expect(window.location.hash).toBe("#/settings?page=masks-zones&camera=cam0");
    act(() => result.current.setTab("storage"));
    expect(window.location.hash).toBe("#/settings");
    expect(result.current.camera).toBeUndefined();
  });

  it("follows hash changes made from outside the page", () => {
    const { result } = renderHook(() => useSettingsTab());
    expect(result.current.view).toBe("storage");

    act(() => {
      window.history.replaceState(null, "", "/aerie/#/settings?tab=memory");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current.view).toBe("memory");

    act(() => {
      window.history.replaceState(null, "", "/aerie/#/settings?page=users&camera=cam0");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.view).toBe("users");
    expect(result.current.camera).toBe("cam0");

    act(() => result.current.setCamera(undefined));
    expect(result.current.camera).toBeUndefined();
    expect(window.location.hash).toBe("#/settings?page=users");
  });

  it("opens static fragments such as #features", () => {
    window.history.replaceState(null, "", "/aerie/#features");
    const { result } = renderHook(() => useSettingsTab());
    expect(result.current.view).toBe("features");
  });
});
