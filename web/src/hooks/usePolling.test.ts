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

  it("pauses polling while the document is hidden and refetches on visibilitychange", async () => {
    let isHidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => isHidden });
    try {
      const load = vi.fn().mockResolvedValue(1);
      const { result } = renderHook(() => usePolling(load, 1000));
      expect(load).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(6000);
      });
      expect(load).not.toHaveBeenCalled();
      expect(result.current.loading).toBe(true);

      isHidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(load).toHaveBeenCalledTimes(1);
      await act(async () => {});
      expect(result.current.data).toBe(1);

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(load).toHaveBeenCalledTimes(3);

      isHidden = true;
      await act(async () => {
        vi.advanceTimersByTime(4000);
      });
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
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

  it("serial: waits for a slow load to settle before scheduling the next poll", async () => {
    const first = deferred<number>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(2);
    const { result, unmount } = renderHook(() => usePolling(load, 1000, { serial: true }));

    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);

    // Several intervals pass while the first request is still in flight.
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve(1);
      await first.promise;
    });
    expect(result.current.data).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(999);
    });
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe(2);

    unmount();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("pauseWhenHidden: skips polls while hidden and refreshes immediately when visible", async () => {
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      const load = vi.fn().mockResolvedValue("ok");
      const { result, unmount } = renderHook(() =>
        usePolling(load, 1000, { pauseWhenHidden: true, serial: true }),
      );
      await act(async () => {});
      expect(load).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(4000);
      });
      expect(load).not.toHaveBeenCalled();

      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => {});
      expect(load).toHaveBeenCalledTimes(1);
      expect(result.current.data).toBe("ok");

      // Polling continues on the normal interval while visible.
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () => {});
      expect(load).toHaveBeenCalledTimes(2);

      // Going hidden again stops the next polls.
      hidden = true;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(3000);
      });
      expect(load).toHaveBeenCalledTimes(2);

      unmount();
      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden;
    }
  });

  it("reload aborts the pending serial timer and loads again", async () => {
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValue(3);
    const { result, unmount } = renderHook(() => usePolling(load, 1000, { serial: true }));
    await act(async () => {});
    expect(result.current.data).toBe(1);

    act(() => result.current.reload());
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe(2);

    // Only one loop is left: reloading did not leave the old timer running.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(3);
    unmount();
  });

  it("serial: reload waits for an in-flight load, never overlaps, and reloading clears on success or error", async () => {
    const poll = deferred<number>();
    const refreshed = deferred<number>();
    const failed = deferred<number>();
    const load = vi
      .fn()
      .mockResolvedValueOnce(1)
      .mockReturnValueOnce(poll.promise)
      .mockReturnValueOnce(refreshed.promise)
      .mockReturnValueOnce(failed.promise)
      .mockResolvedValue(5);
    const { result } = renderHook(() => usePolling(load, 1000, { serial: true }));
    await act(async () => {});
    expect(result.current.loading).toBe(false);
    expect(result.current.reloading).toBe(false);

    // A normal background poll is pending; it must not look like a refresh.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.reloading).toBe(false);

    // Clicking refresh now marks reloading at once but waits for the poll.
    act(() => result.current.reload());
    expect(result.current.reloading).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(load).toHaveBeenCalledTimes(2);

    await act(async () => {
      poll.resolve(2);
      await poll.promise;
    });
    expect(result.current.data).toBe(2);
    expect(load).toHaveBeenCalledTimes(3);
    expect(result.current.reloading).toBe(true);

    await act(async () => {
      refreshed.resolve(3);
      await refreshed.promise;
    });
    expect(result.current.data).toBe(3);
    expect(result.current.reloading).toBe(false);

    // An idle reload starts at once and clears reloading when it rejects.
    act(() => result.current.reload());
    expect(result.current.reloading).toBe(true);
    expect(load).toHaveBeenCalledTimes(4);
    await act(async () => {
      failed.reject(new Error("refresh failed"));
      await failed.promise.catch(() => {});
    });
    expect(result.current.reloading).toBe(false);
    expect(result.current.error).toBe("refresh failed");
    expect(result.current.data).toBe(3);

    // A later reload clears reloading on success too.
    act(() => result.current.reload());
    expect(result.current.reloading).toBe(true);
    await act(async () => {});
    expect(result.current.reloading).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(result.current.data).toBe(5);
  });

  it("ignores an older response that settles after a newer one", async () => {
    const first = deferred<number>();
    const second = deferred<number>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => usePolling(load, 1000));
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(load).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve(2);
      await second.promise;
    });
    expect(result.current.data).toBe(2);

    // The stale first answer arrives late and must not overwrite the newer one.
    await act(async () => {
      first.resolve(1);
      await first.promise;
    });
    expect(result.current.data).toBe(2);
  });
});
