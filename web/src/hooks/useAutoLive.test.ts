import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useAutoLive } from "./useAutoLive";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useAutoLive", () => {
  it("is live while motion is on and still when motion is off from the start", () => {
    const { result, rerender } = renderHook(({ motion }) => useAutoLive(motion), { initialProps: { motion: false } });
    expect(result.current).toBe(false);

    rerender({ motion: true });
    expect(result.current).toBe(true);

    rerender({ motion: false });
    expect(result.current).toBe(true);
  });

  it("stays live for the grace period after motion stops and then falls back to still", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ motion }) => useAutoLive(motion, true, 5000), {
      initialProps: { motion: true },
    });
    expect(result.current).toBe(true);

    rerender({ motion: false });
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(4999));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(false);

    rerender({ motion: true });
    expect(result.current).toBe(true);
  });

  it("goes to still as soon as the first overview says there is no motion", () => {
    const { result, rerender } = renderHook(({ motion }: { motion: boolean | undefined }) => useAutoLive(motion), {
      initialProps: { motion: undefined as boolean | undefined },
    });
    expect(result.current).toBe(true);
    rerender({ motion: false });
    expect(result.current).toBe(false);
  });

  it("always plays live when auto-live is disabled or motion is unknown", () => {
    const off = renderHook(({ motion }) => useAutoLive(motion, false), { initialProps: { motion: false } });
    expect(off.result.current).toBe(true);
    cleanup();

    const unknown = renderHook(() => useAutoLive(undefined, true));
    expect(unknown.result.current).toBe(true);
  });
});
