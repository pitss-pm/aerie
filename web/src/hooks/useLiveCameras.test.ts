import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useLiveCameras } from "./useLiveCameras";
import type { Camera } from "../types";

const cameras: Camera[] = [
  { name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 20, restarts: 0 } },
  { name: "garage", owner: "nvr-b", running_here: false },
];

const overview = {
  cameras: [
    {
      name: "front",
      owner: "lab",
      active: "lab",
      rate: 200000,
      motion: true,
      fps: 20,
      upload: true,
      on: true,
      memory_bytes: 100,
      pending_bytes: 0,
      pending_segments: 0,
    },
  ],
};

type Deferred = { promise: Promise<Response>; resolve: (r: Response) => void; reject: (e: Error) => void };

function deferred(): Deferred {
  let resolve!: (r: Response) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function json(body: unknown, status = 200, statusText = "OK"): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText,
    json: async () => body,
  } as unknown as Response;
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

let visibility: DocumentVisibilityState = "visible";
function setVisible(state: DocumentVisibilityState) {
  visibility = state;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
});

describe("useLiveCameras", () => {
  it("loads cameras and merges the overview by name", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/cameras") return json(cameras);
      if (url === "/api/aerie/overview") return json(overview);
      return json({}, 404, "Not Found");
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useLiveCameras());
    await flush();

    expect(result.current.cameras).toHaveLength(2);
    expect(result.current.cameras?.[0].overview?.motion).toBe(true);
    expect(result.current.cameras?.[1].overview).toBeUndefined();
    expect(result.current.error).toBeUndefined();
    expect(result.current.overviewError).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });

  it("keeps cameras when the overview fails and reports overviewError", async () => {
    let failOverview = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/cameras") return json(cameras);
      if (failOverview) return json({ message: "overview down" }, 500, "Internal Server Error");
      return json(overview);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useLiveCameras());
    await flush();

    expect(result.current.cameras).toHaveLength(2);
    expect(result.current.error).toBeUndefined();
    expect(result.current.overviewError).toBe("overview down");
    expect(result.current.cameras?.[0].overview).toBeUndefined();

    failOverview = false;
    await act(async () => {
      await result.current.refresh();
    });
    await flush();
    expect(result.current.overviewError).toBeUndefined();
    expect(result.current.cameras?.[0].overview?.rate).toBe(200000);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(2);
  });

  it("refresh revalidates cameras and overview with a loading state", async () => {
    const camDeferred = deferred();
    const ovDeferred = deferred();
    let cameraCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/cameras") {
        cameraCalls += 1;
        return cameraCalls === 1 ? Promise.resolve(json(cameras)) : camDeferred.promise;
      }
      return cameraCalls === 1 ? Promise.resolve(json(overview)) : ovDeferred.promise;
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useLiveCameras());
    await flush();
    expect(result.current.loading).toBe(false);

    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.refresh();
    });
    expect(result.current.loading).toBe(true);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/aerie/overview")).toHaveLength(2);

    await act(async () => {
      camDeferred.resolve(json(cameras));
      ovDeferred.resolve(json(overview));
      await pending;
    });
    expect(result.current.loading).toBe(false);
  });

  it("stops polling while the tab is hidden and refreshes when it is shown again", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/cameras") return json(cameras);
      if (url === "/api/aerie/overview") return json(overview);
      return json({}, 404, "Not Found");
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() => useLiveCameras());
    await flush();
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/aerie/overview")).toHaveLength(1);

    await act(async () => {
      setVisible("hidden");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/aerie/overview")).toHaveLength(1);

    await act(async () => {
      setVisible("visible");
    });
    await flush();
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/aerie/overview")).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/cameras")).toHaveLength(3);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === "/api/aerie/overview")).toHaveLength(4);
  });

  it("reports cameras errors and recovers on refresh", async () => {
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/cameras") {
          if (fail) return json({ message: "the network is down" }, 500, "Internal Server Error");
          return json(cameras);
        }
        return json(overview);
      }),
    );

    const { result } = renderHook(() => useLiveCameras());
    await flush();
    expect(result.current.error).toBe("the network is down");
    expect(result.current.cameras).toBeUndefined();

    fail = false;
    await act(async () => {
      await result.current.refresh();
    });
    await flush();
    expect(result.current.error).toBeUndefined();
    expect(result.current.cameras).toHaveLength(2);
  });
});
