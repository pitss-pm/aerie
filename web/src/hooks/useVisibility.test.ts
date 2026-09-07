import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useDocumentVisible, useInView } from "./useVisibility";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
}

beforeEach(() => {
  setVisibility("visible");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  setVisibility("visible");
});

describe("useDocumentVisible", () => {
  it("follows visibilitychange events", () => {
    const { result } = renderHook(() => useDocumentVisible());
    expect(result.current).toBe(true);

    setVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe(false);

    setVisibility("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe(true);
  });
});

describe("useInView", () => {
  it("starts in view and updates when IntersectionObserver reports a change", () => {
    let callback: IntersectionObserverCallback | undefined;
    const disconnect = vi.fn();
    const observe = vi.fn();
    class FakeIO {
      constructor(cb: IntersectionObserverCallback) {
        callback = cb;
      }
      observe = observe;
      disconnect = disconnect;
      unobserve() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = "";
      thresholds = [];
    }
    vi.stubGlobal("IntersectionObserver", FakeIO);

    const { result, unmount } = renderHook(() => {
      const ref = { current: document.createElement("div") };
      return useInView(ref, 0.5);
    });
    expect(observe).toHaveBeenCalled();
    expect(result.current).toBe(true);

    act(() => {
      callback?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(result.current).toBe(false);

    act(() => {
      callback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(result.current).toBe(true);

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("stays in view where IntersectionObserver is missing", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { result } = renderHook(() => {
      const ref = { current: document.createElement("div") };
      return useInView(ref);
    });
    expect(result.current).toBe(true);
  });
});
