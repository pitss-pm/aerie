import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { aggregateCalendar, summaryUrls, useEventCalendar } from "./useEventCalendar";
import { jsonResponse, stubFetch } from "../../test/helpers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("event calendar helpers", () => {
  it("adds summary groups and recording days together by day", () => {
    const days = aggregateCalendar(
      [
        { camera: "front", label: "person", day: "2026-12-20", count: 3 },
        { camera: "garage", label: "car", day: "2026-12-20", count: 2 },
        { camera: "front", label: "person", day: "2026-12-19", count: 1 },
      ],
      { "2026-12-20": true, "2026-12-18": true, "2026-12-17": false },
    );
    expect(days["2026-12-20"]).toEqual({ day: "2026-12-20", events: 5, recordings: true });
    expect(days["2026-12-19"]).toEqual({ day: "2026-12-19", events: 1, recordings: false });
    expect(days["2026-12-18"]).toEqual({ day: "2026-12-18", events: 0, recordings: true });
    expect(days["2026-12-17"]).toBeUndefined();
    expect(aggregateCalendar(undefined, undefined)).toEqual({});
  });

  it("builds summary URLs with the timezone, cameras and filters", () => {
    const urls = summaryUrls(
      { cameras: ["front", "garage"], labels: ["person"], zones: ["porch"], groups: ["outside"] },
      { timezone: "America/New_York" },
    );
    expect(urls.events).toBe(
      "/api/events/summary?timezone=America%2FNew_York&cameras=front%2Cgarage&labels=person&zones=porch&groups=outside",
    );
    expect(urls.recordings).toBe(
      "/api/recordings/summary?timezone=America%2FNew_York&cameras=front%2Cgarage&groups=outside",
    );
  });
});

describe("useEventCalendar", () => {
  it("loads summaries when enabled with the timezone and cameras", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/events/summary")) {
        return jsonResponse([{ camera: "front", label: "person", day: "2026-12-20", count: 4, data: {}, zones: [] }]);
      }
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ "2026-12-20": true });
      throw new Error(`unexpected request ${url}`);
    });
    const { result, rerender } = renderHook(
      ({ enabled }) => useEventCalendar(enabled, { cameras: ["front"] }, { timezone: "UTC" }),
      { initialProps: { enabled: false } },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.days).toEqual({});

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.days["2026-12-20"]).toEqual({ day: "2026-12-20", events: 4, recordings: true }));
    expect(fetchMock).toHaveBeenCalledWith("/api/events/summary?timezone=UTC&cameras=front", undefined);
    expect(fetchMock).toHaveBeenCalledWith("/api/recordings/summary?timezone=UTC&cameras=front", undefined);
    expect(result.current.loading).toBe(false);
  });

  it("keeps whichever summary works and reports an error when both fail", async () => {
    let fail = false;
    stubFetch((url) => {
      if (url.startsWith("/api/events/summary")) {
        if (fail) return jsonResponse({ message: "summary is down" }, 500, "Internal Server Error");
        return jsonResponse([]);
      }
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ "2026-12-21": true });
      throw new Error(`unexpected request ${url}`);
    });
    const { result, rerender } = renderHook(
      ({ cam }) => useEventCalendar(true, { cameras: cam ? [cam] : [] }),
      { initialProps: { cam: "" } },
    );
    await waitFor(() => expect(result.current.days["2026-12-21"]?.recordings).toBe(true));
    expect(result.current.error).toBeUndefined();

    fail = true;
    act(() => {
      rerender({ cam: "garage" });
    });
    // Recordings still load, so no error is shown and the days remain useful.
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.days["2026-12-21"]?.recordings).toBe(true);
    expect(result.current.error).toBeUndefined();

    cleanup();
    const bothFail = stubFetch(() => jsonResponse({ message: "summary is down" }, 500, "Internal Server Error"));
    const { result: failed } = renderHook(() => useEventCalendar(true, {}, { timezone: "UTC" }));
    await waitFor(() => expect(failed.current.error).toBe("summary is down"));
    expect(bothFail).toHaveBeenCalledTimes(2);
  });
});
