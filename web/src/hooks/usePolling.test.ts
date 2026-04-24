import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { usePolling } from "./usePolling";

// deferred is a promise whose settlement the test picks.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("usePolling", () => {
  it("loads at once, keeps polling and stops on unmount", async () => {
    const load = vi.fn().mockResolvedValue(7);
    const { result, unmount } = renderHook(() => usePolling(load, 1000));

    expect(result.current.loading).toBe(true);
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.data).toBe(7);
    expect(result.current.loading).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(load).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(load).toHaveBeenCalledTimes(5);

    unmount();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(load).toHaveBeenCalledTimes(5);
  });

  it("loads once and does not poll when every is 0", async () => {
    const load = vi.fn().mockResolvedValue("once");
    const { result } = renderHook(() => usePolling(load));

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.data).toBe("once");
  });

  it("exposes an error, keeps the last value and reload fetches again", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error("the node is unreachable"))
      .mockResolvedValueOnce(2);
    const { result } = renderHook(() => usePolling(load, 0));

    await act(async () => {});
    expect(result.current.data).toBe(1);
    expect(result.current.error).toBeUndefined();

    act(() => result.current.reload());
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBe("the node is unreachable");
    expect(result.current.data).toBe(1);

    act(() => result.current.reload());
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBeUndefined();
    expect(result.current.data).toBe(2);
  });

  it("ignores a load that settles after unmount", async () => {
    const first = deferred<number>();
    const second = deferred<number>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, unmount } = renderHook(() => usePolling(load, 500));

    await act(async () => {
      first.resolve(1);
      await first.promise;
    });
    expect(result.current.data).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(load).toHaveBeenCalledTimes(2);

    unmount();
    await act(async () => {
      second.resolve(2);
      await second.promise;
    });
    expect(result.current.data).toBe(1);
  });
});
