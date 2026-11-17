import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSystemHash, systemHash, useSystemView } from "./useSystemView";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("parseSystemHash", () => {
  it("defaults to the overview and understands each view", () => {
    expect(parseSystemHash("")).toEqual({ view: "overview" });
    expect(parseSystemHash("#/system")).toEqual({ view: "overview" });
    expect(parseSystemHash("#/system?view=storage")).toEqual({ view: "storage" });
    expect(parseSystemHash("#/system?view=mesh")).toEqual({ view: "mesh" });
    expect(parseSystemHash("#/system?view=bogus")).toEqual({ view: "overview" });
  });

  it("opens cameras when a camera is linked, and keeps unknown view with camera sensible", () => {
    expect(parseSystemHash("#/system?camera=cam0")).toEqual({ view: "cameras", camera: "cam0" });
    expect(parseSystemHash("#/system?view=cameras&camera=cam0")).toEqual({ view: "cameras", camera: "cam0" });
    expect(parseSystemHash("#/system?view=mesh&camera=cam0")).toEqual({ view: "mesh", camera: "cam0" });
  });
});

describe("systemHash", () => {
  it("serialises only non-default values", () => {
    expect(systemHash("#/system", { view: "overview" })).toBe("#/system");
    expect(systemHash("#/system?old=1", { view: "cameras" })).toBe("#/system?view=cameras");
    expect(systemHash("#/system?old=1", { view: "cameras", camera: "cam0" })).toBe(
      "#/system?view=cameras&camera=cam0",
    );
  });
});

describe("useSystemView", () => {
  it("reads a deep link and keeps the URL hash in step with the selected view and camera", () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=storage&camera=cam0");
    const { result } = renderHook(() => useSystemView());
    expect(result.current.view).toBe("storage");
    expect(result.current.camera).toBe("cam0");

    act(() => result.current.setView("logs"));
    expect(result.current.view).toBe("logs");
    expect(result.current.camera).toBeUndefined();
    expect(window.location.hash).toBe("#/system?view=logs");

    act(() => result.current.toggleCamera("cam0"));
    expect(result.current.view).toBe("cameras");
    expect(result.current.camera).toBe("cam0");
    expect(window.location.hash).toBe("#/system?view=cameras&camera=cam0");

    act(() => result.current.toggleCamera("cam0"));
    expect(result.current.camera).toBeUndefined();
    expect(window.location.hash).toBe("#/system?view=cameras");

    act(() => result.current.setCamera("cam1"));
    expect(result.current.camera).toBe("cam1");
    expect(window.location.hash).toBe("#/system?view=cameras&camera=cam1");

    act(() => result.current.setCamera(undefined));
    expect(result.current.camera).toBeUndefined();
    expect(window.location.hash).toBe("#/system?view=cameras");

    act(() => result.current.setView("overview"));
    expect(window.location.hash).toBe("#/system");
  });

  it("follows hash changes made from outside the page", () => {
    const { result } = renderHook(() => useSystemView());
    expect(result.current.view).toBe("overview");
    act(() => {
      window.history.replaceState(null, "", "/aerie/#/system?view=storage");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current.view).toBe("storage");
  });

  it("changes state without touching the URL outside the app shell", () => {
    const { result } = renderHook(() => useSystemView());
    act(() => result.current.setView("cameras"));
    expect(result.current.view).toBe("cameras");
    expect(window.location.hash).toBe("");
  });

  it("pushes a history entry for user view changes so Back walks the sections", async () => {
    window.history.replaceState(null, "", "/aerie/#/system");
    const push = vi.spyOn(window.history, "pushState");
    const { result } = renderHook(() => useSystemView());
    act(() => result.current.setView("storage"));
    act(() => result.current.setView("logs"));
    expect(push).toHaveBeenCalled();
    expect(window.location.hash).toBe("#/system?view=logs");

    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(result.current.view).toBe("storage"));
    expect(window.location.hash).toBe("#/system?view=storage");
  });

  it("re-syncs when the router location key changes, for example after clicking the active rail link", () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=storage");
    const { result, rerender } = renderHook(({ key }: { key?: string }) => useSystemView(key), {
      initialProps: { key: "a|/system" } as { key?: string },
    });
    expect(result.current.view).toBe("storage");

    window.history.replaceState(null, "", "/aerie/#/system");
    rerender({ key: "b|/system" });
    expect(result.current.view).toBe("overview");
  });

  it("canonicalises the URL with replaceState without adding a history entry", () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=mesh");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    const { result } = renderHook(() => useSystemView());
    act(() => result.current.replaceQuery({ view: "overview" }));
    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalled();
    expect(result.current.view).toBe("overview");
    expect(window.location.hash).toBe("#/system");
  });
});
