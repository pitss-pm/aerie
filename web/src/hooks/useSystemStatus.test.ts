import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useSystemStatus } from "./useSystemStatus";
import { useSystemOverview } from "./useSystemOverview";
import { jsonResponse, stubFetch } from "../test/helpers";
import { richOverview, richStatus } from "../test/systemFixtures";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("System hook serial polling", () => {
  it("useSystemStatus never overlaps polls when a status answer is slower than the interval", async () => {
    const resolvers: Array<() => void> = [];
    let statsCalls = 0;
    let active = 0;
    let maxActive = 0;
    stubFetch((url) => {
      if (url === "/api/health") return jsonResponse({ status: "ok", node: "lab" });
      if (url === "/api/aerie/stats") {
        statsCalls++;
        active++;
        maxActive = Math.max(maxActive, active);
        return new Promise<Response>((resolve) => {
          resolvers.push(() => {
            active--;
            resolve(jsonResponse(richStatus));
          });
        });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const { result, unmount } = renderHook(() => useSystemStatus(5000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(statsCalls).toBe(1);

    // The 5s interval passes twice while the first 6s request is in flight;
    // no second request may start.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(statsCalls).toBe(1);
    expect(maxActive).toBe(1);
    resolvers.splice(0).forEach((resolve) => resolve());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status?.node).toBe("lab");

    // The next poll is scheduled 5s after the previous one settled.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4999);
    });
    expect(statsCalls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(statsCalls).toBe(2);
    expect(maxActive).toBe(1);
    resolvers.splice(0).forEach((resolve) => resolve());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(false);
    unmount();
  });

  it("useSystemOverview waits for a slow overview to settle before polling again", async () => {
    const resolvers: Array<() => void> = [];
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    stubFetch((url) => {
      if (url === "/api/aerie/overview") {
        calls++;
        active++;
        maxActive = Math.max(maxActive, active);
        return new Promise<Response>((resolve) => {
          resolvers.push(() => {
            active--;
            resolve(jsonResponse(richOverview));
          });
        });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const { result } = renderHook(() => useSystemOverview(5000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7000);
    });
    expect(calls).toBe(1);
    expect(maxActive).toBe(1);
    resolvers.splice(0).forEach((resolve) => resolve());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview?.node).toBe("lab");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(calls).toBe(2);
    expect(maxActive).toBe(1);
    resolvers.splice(0).forEach((resolve) => resolve());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  });
});
