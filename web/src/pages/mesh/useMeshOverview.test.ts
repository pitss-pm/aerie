import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { makeOverview, labNode } from "./fixtures";
import { useMeshOverview } from "./useMeshOverview";
import type { Overview } from "./types";
import { jsonResponse, stubFetch } from "../../test/helpers";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useMeshOverview", () => {
  it("polls every two seconds, accumulates history and remembers lost nodes for two minutes", async () => {
    const twoNodes = makeOverview();
    const oneNode: Overview = { ...makeOverview(), nodes: [structuredClone(labNode)] };
    let calls = 0;
    stubFetch((url) => {
      expect(url).toBe("/api/aerie/overview");
      calls += 1;
      return jsonResponse(calls === 1 ? twoNodes : oneNode);
    });

    const { result } = renderHook(() => useMeshOverview(2000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview?.nodes).toHaveLength(2);
    expect(result.current.tracking.history.get("lab")).toHaveLength(1);
    expect(result.current.error).toBeUndefined();

    // Next poll: "phone" vanished and is remembered as lost.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.overview?.nodes).toHaveLength(1);
    expect([...result.current.tracking.gone.keys()]).toEqual(["phone"]);
    expect(result.current.tracking.history.get("lab")).toHaveLength(2);

    // After more than two minutes the lost node is dropped from memory.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(122_000);
    });
    expect(result.current.tracking.gone.size).toBe(0);
    // 63 more polls happened, and history is still capped.
    expect(result.current.tracking.history.get("lab")!.length).toBeLessThanOrEqual(150);

    // The last fetch failed? No: all polls succeeded and the interval keeps running.
    expect(calls).toBeGreaterThan(60);
  });

  it("does not poll or add samples while the document is hidden and resumes at once when visible", async () => {
    let isHidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => isHidden });
    try {
      let calls = 0;
      stubFetch(() => {
        calls += 1;
        return jsonResponse(makeOverview());
      });
      const { result } = renderHook(() => useMeshOverview(2000));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(calls).toBe(0);
      expect(result.current.tracking.history.size).toBe(0);
      expect(result.current.loading).toBe(true);

      isHidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(calls).toBe(1);
      expect(result.current.overview?.nodes).toHaveLength(2);
      expect(result.current.tracking.history.get("lab")).toHaveLength(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(calls).toBe(2);
      expect(result.current.tracking.history.get("lab")).toHaveLength(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(calls).toBe(3);
      expect(result.current.tracking.history.get("lab")).toHaveLength(3);
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
  });

  it("serial: keeps at most one overview request in flight and next polls two seconds after it settles", async () => {
    let calls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const pending: Array<(r: Response) => void> = [];
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          calls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          pending.push((r) => {
            inFlight -= 1;
            resolve(r);
          });
        }),
    );
    const { result, unmount } = renderHook(() => useMeshOverview(2000));
    expect(result.current.loading).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(calls).toBe(1);
    expect(maxInFlight).toBe(1);
    expect(result.current.loading).toBe(true);

    const first = makeOverview();
    await act(async () => {
      pending.shift()!(jsonResponse(first));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview?.nodes).toHaveLength(2);
    expect(result.current.loading).toBe(false);
    expect(result.current.tracking.history.get("lab")).toHaveLength(1);

    // The next poll is scheduled two seconds after the first settles.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toBe(2);
    expect(maxInFlight).toBe(1);

    await act(async () => {
      pending.shift()!(jsonResponse(first));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.tracking.history.get("lab")).toHaveLength(2);
    unmount();
  });

  it("serial: a manual refresh waits behind an in-flight poll, keeps history ordered and clears reloading", async () => {
    let calls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const pending: Array<(r: Response) => void> = [];
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          calls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          pending.push((r) => {
            inFlight -= 1;
            resolve(r);
          });
        }),
    );
    const { result } = renderHook(() => useMeshOverview(2000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toBe(1);

    await act(async () => {
      result.current.reload();
    });
    expect(result.current.reloading).toBe(true);
    expect(calls).toBe(1);
    expect(maxInFlight).toBe(1);

    const first = makeOverview();
    first.nodes[0].load = { ...first.nodes[0].load!, upload: 1_000_000 };
    await act(async () => {
      pending.shift()!(jsonResponse(first));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview?.nodes[0].load?.upload).toBe(1_000_000);
    expect(calls).toBe(2);
    expect(result.current.reloading).toBe(true);
    expect(maxInFlight).toBe(1);

    const second = makeOverview();
    second.nodes[0].load = { ...second.nodes[0].load!, upload: 9_000_000 };
    await act(async () => {
      pending.shift()!(jsonResponse(second));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview?.nodes[0].load?.upload).toBe(9_000_000);
    expect(result.current.reloading).toBe(false);
    expect(maxInFlight).toBe(1);
    const history = result.current.tracking.history.get("lab")!;
    expect(history).toHaveLength(2);
    expect(history[0].out).toBe(1_000_000);
    expect(history[1].out).toBe(9_000_000);
  });

  it("exposes an error while keeping the last overview", async () => {
    const o = makeOverview();
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      if (calls === 1) return jsonResponse(o);
      throw new Error("Aerie does not answer");
    });
    const { result } = renderHook(() => useMeshOverview(2000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.overview).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.error).toBe("Aerie does not answer");
    expect(result.current.overview?.node).toBe("lab");
    expect(result.current.tracking.history.get("lab")).toHaveLength(1);
  });
});
