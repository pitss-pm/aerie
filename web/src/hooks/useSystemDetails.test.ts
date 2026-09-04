import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useSystemDetails } from "./useSystemDetails";
import { jsonResponse, stubFetch } from "../test/helpers";
import { richHistory, richStats, richStatus, richStorageByCamera, textResponse } from "../test/systemFixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tzQuery = () => encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);

describe("useSystemDetails", () => {
  it("loads version, stats, history, recording days in local time, storage and logs together", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/recordings/summary")) {
        expect(url).toBe(`/api/recordings/summary?timezone=${tzQuery()}`);
        return jsonResponse({ "2026-12-21": true, "2026-12-20": true, "2026-12-19": false });
      }
      switch (url) {
        case "/api/version":
          return textResponse("0.16.3-aerie\n");
        case "/api/stats":
          return jsonResponse(richStats);
        case "/api/stats/history":
          return jsonResponse(richHistory);
        case "/api/recordings/storage":
          return jsonResponse(richStorageByCamera);
        case "/api/logs/aerie":
          return jsonResponse({ lines: ["one"], totalLines: 1 });
        default:
          throw new Error(`unexpected request ${url}`);
      }
    });
    const { result } = renderHook(() => useSystemDetails(0));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.details.version).toBe("0.16.3-aerie");
    expect(result.current.details.stats?.service?.uptime).toBe(3725);
    expect(result.current.details.history).toHaveLength(2);
    expect(result.current.details.recordingDays).toEqual(["2026-12-20", "2026-12-21"]);
    expect(result.current.details.storageByCamera?.cam0.bandwidth).toBe(123.4);
    expect(result.current.details.logs).toEqual({ lines: ["one"], totalLines: 1 });
    expect(result.current.details.versionError).toBeUndefined();
    expect(result.current.details.statsError).toBeUndefined();
    expect(result.current.details.statsApiAvailable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("encodes the browser timezone with slashes in the recordings summary query", async () => {
    vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({
      resolvedOptions: () => ({ timeZone: "Asia/Kolkata" }),
    } as unknown as Intl.DateTimeFormat);
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ "2026-12-21": true });
      return richAnswerForDetails(url);
    });
    const { result } = renderHook(() => useSystemDetails(0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.details.recordingDays).toEqual(["2026-12-21"]);
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).toContain("/api/recordings/summary?timezone=Asia%2FKolkata");
    expect(urls.some((u) => u.includes("timezone=Asia/Kolkata"))).toBe(false);
  });

  it("keeps working parts and reports each unavailable endpoint on its own", async () => {
    stubFetch((url) => {
      if (url.startsWith("/api/recordings/summary")) return jsonResponse("nonsense");
      switch (url) {
        case "/api/version":
          return textResponse("bad gateway", 502, "Bad Gateway");
        case "/api/stats":
          return jsonResponse({ message: "Aerie does not support this yet" }, 501, "Not Implemented");
        case "/api/stats/history":
          return jsonResponse([], 200);
        case "/api/recordings/storage":
          throw new Error("network down");
        case "/api/logs/aerie":
          return jsonResponse({ lines: "not an array" });
        default:
          throw new Error(`unexpected request ${url}`);
      }
    });
    const { result } = renderHook(() => useSystemDetails(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.details.version).toBeUndefined();
    expect(result.current.details.versionError).toBe("bad gateway");
    expect(result.current.details.stats).toBeUndefined();
    expect(result.current.details.statsError).toBe("Aerie does not support this yet");
    expect(result.current.details.history).toEqual([]);
    expect(result.current.details.historyError).toBeUndefined();
    expect(result.current.details.recordingDays).toEqual([]);
    expect(result.current.details.recordingDaysError).toBe("Unexpected answer");
    expect(result.current.details.storageByCamera).toBeUndefined();
    expect(result.current.details.storageByCameraError).toBe("network down");
    expect(result.current.details.logs).toBeUndefined();
    expect(result.current.details.logsError).toBe("Unexpected answer");
  });

  it("treats a standalone node with 404 extended routes and Aerie-shaped stats as stats off", async () => {
    const standaloneStatus = { ...richStatus, node: "solo" };
    const fetchMock = stubFetch((url) => {
      switch (url) {
        case "/api/version":
          return textResponse("404 page not found\n", 404, "Not Found");
        case "/api/stats":
          return jsonResponse(standaloneStatus);
        default:
          throw new Error(`unexpected request ${url}`);
      }
    });
    const { result } = renderHook(() => useSystemDetails(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.details.statsApiAvailable).toBe(false);
    expect(result.current.details.statsError).toContain("extended stats API is off");
    expect(result.current.details.version).toBeUndefined();
    expect(result.current.details.versionError).toBeUndefined();
    expect(result.current.details.stats).toBeUndefined();
    expect(result.current.details.statsError).toBeUndefined();
    expect(result.current.details.history).toEqual([]);
    expect(result.current.details.historyError).toBeUndefined();
    expect(result.current.details.recordingDays).toEqual([]);
    expect(result.current.details.recordingDaysError).toBeUndefined();
    expect(result.current.details.storageByCamera).toBeUndefined();
    expect(result.current.details.storageByCameraError).toBeUndefined();
    expect(result.current.details.logs).toBeUndefined();
    expect(result.current.details.logsError).toBeUndefined();
  });

  it("does not cast Aerie-shaped /api/stats to extended stats even when /api/version answers", async () => {
    const fetchMock = stubFetch((url) => {
      switch (url) {
        case "/api/version":
          return textResponse("0.16.3-aerie");
        case "/api/stats":
          return jsonResponse({ node: "solo", pool_version: 7, cameras: [] });
        default:
          throw new Error(`unexpected request ${url}`);
      }
    });
    const { result } = renderHook(() => useSystemDetails(0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.details.statsApiAvailable).toBe(false);
    expect(result.current.details.stats).toBeUndefined();
    expect(result.current.details.statsError).toBeUndefined();
  });

  it("returns stable empty details before the first answer", () => {
    stubFetch(() => new Promise<Response>(() => {}));
    const { result } = renderHook(() => useSystemDetails(0));
    expect(result.current.details.history).toEqual([]);
    expect(result.current.details.recordingDays).toEqual([]);
    expect(result.current.loading).toBe(true);
  });
});

function richAnswerForDetails(url: string): Response {
  switch (url) {
    case "/api/version":
      return textResponse("0.16.3-aerie");
    case "/api/stats":
      return jsonResponse(richStats);
    case "/api/stats/history":
      return jsonResponse(richHistory);
    case "/api/recordings/storage":
      return jsonResponse(richStorageByCamera);
    case "/api/logs/aerie":
      return jsonResponse({ lines: ["one"], totalLines: 1 });
    default:
      throw new Error(`unexpected request ${url}`);
  }
}
