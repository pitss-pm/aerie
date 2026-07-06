import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useSystemDetails } from "./useSystemDetails";
import { jsonResponse, stubFetch } from "../test/helpers";
import { richHistory, richStats, richStorageByCamera, textResponse } from "../test/systemFixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSystemDetails", () => {
  it("loads version, stats, history, recording days, storage and logs together", async () => {
    const fetchMock = stubFetch((url) => {
      switch (url) {
        case "/api/version":
          return textResponse("0.16.3-aerie\n");
        case "/api/stats":
          return jsonResponse(richStats);
        case "/api/stats/history":
          return jsonResponse(richHistory);
        case "/api/recordings/summary":
          return jsonResponse({ "2026-12-21": true, "2026-12-20": true, "2026-12-19": false });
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
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("keeps working parts and reports each unavailable endpoint on its own", async () => {
    stubFetch((url) => {
      switch (url) {
        case "/api/version":
          return textResponse("bad gateway", 502, "Bad Gateway");
        case "/api/stats":
          return jsonResponse({ message: "Aerie does not support this yet" }, 501, "Not Implemented");
        case "/api/stats/history":
          return jsonResponse([], 200);
        case "/api/recordings/summary":
          return jsonResponse("nonsense");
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

  it("returns stable empty details before the first answer", () => {
    stubFetch(() => new Promise<Response>(() => {}));
    const { result } = renderHook(() => useSystemDetails(0));
    expect(result.current.details.history).toEqual([]);
    expect(result.current.details.recordingDays).toEqual([]);
    expect(result.current.loading).toBe(true);
  });
});
