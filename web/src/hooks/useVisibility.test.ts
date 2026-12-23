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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  setVisibility("visible");
});

// stubInViewObserver installs a controllable IntersectionObserver and returns
// the mocks plus enter/leave helpers that report an intersection change.
function stubInViewObserver() {
  let callback: IntersectionObserverCallback | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();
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
  const report = (isIntersecting: boolean) =>
    act(() => {
      callback?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
  return { observe, disconnect, enter: () => report(true), leave: () => report(false) };
}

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
    const io = stubInViewObserver();

    const { result, unmount } = renderHook(() => {
      const ref = { current: document.createElement("div") };
      return useInView(ref, 0.5);
    });
    expect(io.observe).toHaveBeenCalled();
    expect(result.current).toBe(true);

    io.leave();
    expect(result.current).toBe(false);

    io.enter();
    expect(result.current).toBe(true);

    unmount();
    expect(io.disconnect).toHaveBeenCalled();
  });

  it("keeps the element in view when it returns before the linger ends", () => {
    vi.useFakeTimers();
    const io = stubInViewObserver();
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() => useInView(ref, 0, 5000));

    io.leave();
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(result.current).toBe(true);

    io.enter();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(true);
  });

  it("reports the element out of view once the linger has passed", () => {
    vi.useFakeTimers();
    const io = stubInViewObserver();
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() => useInView(ref, 0, 5000));

    io.leave();
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);

    io.enter();
    expect(result.current).toBe(true);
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
