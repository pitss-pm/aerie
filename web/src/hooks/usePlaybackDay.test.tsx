import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { usePlaybackDay, PLAYBACK_EVENT_LIMIT } from "./usePlaybackDay";
import { jsonResponse, stubFetch } from "../test/helpers";
import { dayBounds } from "../lib/playback";
import type { Event } from "../types";

function event(i: number): Event {
  return {
    id: `e${i}`,
    camera: "front",
    label: "motion",
    sub_label: null,
    start_time: 1797900000 + i,
    end_time: null,
    score: 0.5,
    top_score: 0.5,
    stationary: false,
    box: [0, 0, 0, 0],
    zones: [],
    entered_zones: [],
    has_clip: false,
    has_snapshot: false,
  };
}

function events(n: number): Event[] {
  return Array.from({ length: n }, (_, i) => event(i));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePlaybackDay", () => {
  it("asks for all retained events and flags when the cap is reached", async () => {
    const urls: string[] = [];
    let count = 153;
    stubFetch((url) => {
      urls.push(url);
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings?")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events/summary")) return jsonResponse([]);
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse(events(count));
      throw new Error(`unexpected ${url}`);
    });
    const { result, rerender } = renderHook(() => usePlaybackDay("front", "2026-12-22", "UTC"));
    await waitFor(() => expect(result.current.events).toHaveLength(153));
    expect(result.current.eventsError).toBeUndefined();
    expect(result.current.eventsLoading).toBe(false);
    expect(result.current.eventsTruncated).toBe(false);
    const eventsUrl = urls.find((u) => u.startsWith("/api/events?"))!;
    expect(eventsUrl).toContain("cameras=front");
    expect(eventsUrl).toContain(`limit=${PLAYBACK_EVENT_LIMIT}`);
    expect(PLAYBACK_EVENT_LIMIT).toBe(500);
    // The oldest event (newest-first API order aside) is still present.
    expect(result.current.events.some((e) => e.id === "e152")).toBe(true);

    count = 500;
    result.current.eventsReload();
    rerender();
    await waitFor(() => expect(result.current.events).toHaveLength(500));
    expect(result.current.eventsTruncated).toBe(true);
  });

  it("keeps an error and loading state for every query", async () => {
    stubFetch((url) => {
      if (url.startsWith("/api/front/recordings/summary")) throw new Error("summary down");
      if (url.startsWith("/api/front/recordings?")) throw new Error("storage down");
      if (url.startsWith("/api/recordings/summary")) throw new Error("days down");
      if (url.startsWith("/api/events/summary")) throw new Error("event days down");
      if (url.startsWith("/api/review/activity/motion")) throw new Error("motion down");
      if (url.startsWith("/api/events?")) throw new Error("events down");
      throw new Error(`unexpected ${url}`);
    });
    const { result } = renderHook(() => usePlaybackDay("front", "2026-12-22", "UTC"));
    expect(result.current.recordings.loading).toBe(true);
    expect(result.current.summaryLoading).toBe(true);
    expect(result.current.motionLoading).toBe(true);
    expect(result.current.eventsLoading).toBe(true);

    await waitFor(() => expect(result.current.recordings.error).toBe("storage down"));
    await waitFor(() => expect(result.current.summaryError).toBe("summary down"));
    await waitFor(() => expect(result.current.daysError).toBe("days down"));
    await waitFor(() => expect(result.current.eventDaysError).toBe("event days down"));
    await waitFor(() => expect(result.current.motionError).toBe("motion down"));
    await waitFor(() => expect(result.current.eventsError).toBe("events down"));

    expect(result.current.recordings.data).toBeUndefined();
    expect(result.current.summary).toBeUndefined();
    expect(result.current.recordings.loading).toBe(false);
    expect(result.current.summaryLoading).toBe(false);
    expect(result.current.motionLoading).toBe(false);
    expect(result.current.eventsLoading).toBe(false);
    expect(result.current.days).toEqual({});
    expect(result.current.eventDays).toEqual({});
    expect(result.current.motion).toEqual([]);
    expect(result.current.events).toEqual([]);
  });

  it("hides another camera's days, event days and summary while it loads", async () => {
    let resolveBack: (() => void) | undefined;
    const backGate = new Promise<void>((r) => (resolveBack = r));
    stubFetch(async (url) => {
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse([{ day: "2026-12-22", events: 1, hours: [] }]);
      if (url.startsWith("/api/back/recordings/summary")) {
        await backGate;
        return jsonResponse([{ day: "2026-12-21", events: 2, hours: [] }]);
      }
      if (url.startsWith("/api/front/recordings?")) return jsonResponse([]);
      if (url.startsWith("/api/back/recordings?")) {
        await backGate;
        return jsonResponse([]);
      }
      if (url.startsWith("/api/recordings/summary")) {
        if (url.includes("cameras=back")) {
          await backGate;
          return jsonResponse({ "2026-12-21": true });
        }
        return jsonResponse({ "2026-12-22": true });
      }
      if (url.startsWith("/api/events/summary")) {
        return jsonResponse([
          { camera: "front", day: "2026-12-22", count: 4 },
          { camera: "back", day: "2026-12-21", count: 1 },
        ]);
      }
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected ${url}`);
    });

    const { result, rerender } = renderHook(({ cam }) => usePlaybackDay(cam, "2026-12-22", "UTC"), {
      initialProps: { cam: "front" },
    });
    await waitFor(() => expect(result.current.days).toEqual({ "2026-12-22": true }));
    expect(result.current.eventDays).toEqual({ "2026-12-22": 4 });
    expect(result.current.summary?.[0].day).toBe("2026-12-22");

    rerender({ cam: "back" });
    // The previous camera's dots, events and summary are not shown.
    expect(result.current.days).toEqual({});
    expect(result.current.eventDays).toEqual({});
    expect(result.current.summary).toBeUndefined();
    expect(result.current.summaryLoading).toBe(true);
    expect(result.current.daysLoading).toBe(true);

    resolveBack?.();
    await waitFor(() => expect(result.current.days).toEqual({ "2026-12-21": true }));
    expect(result.current.eventDays).toEqual({ "2026-12-21": 1 });
    expect(result.current.summary?.[0].day).toBe("2026-12-21");
    expect(result.current.summaryLoading).toBe(false);
  });

  it("hides an error from the previous day while the new day loads", async () => {
    let releaseToday: (() => void) | undefined;
    const gate = new Promise<void>((r) => (releaseToday = r));
    const [yFrom] = dayBounds("2026-12-21", "UTC");
    const recToday = { id: "t", start_time: 1797900000, end_time: 1797900600, duration: 600, segment_size: 1, motion: 0, objects: 0 };
    stubFetch(async (url) => {
      const u = new URL(url, "http://localhost");
      const after = Number(u.searchParams.get("after") ?? 0);
      if (u.pathname === "/api/front/recordings") {
        if (after === yFrom) throw new Error("storage hiccup");
        await gate;
        return jsonResponse([recToday]);
      }
      if (u.pathname === "/api/front/recordings/summary") {
        if (u.searchParams.has("timezone")) return jsonResponse([]);
      }
      if (u.pathname === "/api/recordings/summary") return jsonResponse({});
      if (u.pathname === "/api/events/summary") return jsonResponse([]);
      if (u.pathname === "/api/review/activity/motion") return jsonResponse([]);
      if (u.pathname === "/api/events") return jsonResponse([]);
      throw new Error(`unexpected ${url}`);
    });
    const { result, rerender } = renderHook(({ day }) => usePlaybackDay("front", day, "UTC"), {
      initialProps: { day: "2026-12-21" },
    });
    await waitFor(() => expect(result.current.recordings.error).toBe("storage hiccup"));
    expect(result.current.recordings.loading).toBe(false);

    rerender({ day: "2026-12-22" });
    // The failed yesterday stays hidden: today has no error and is loading.
    expect(result.current.recordings.error).toBeUndefined();
    expect(result.current.recordings.loading).toBe(true);
    expect(result.current.recordings.data).toBeUndefined();

    releaseToday?.();
    await waitFor(() => expect(result.current.recordings.data).toEqual([recToday]));
    expect(result.current.recordings.error).toBeUndefined();
    expect(result.current.recordings.loading).toBe(false);
  });

  it("uses the configured timezone for day bounds and summary queries", async () => {
    const urls: string[] = [];
    stubFetch((url) => {
      urls.push(url);
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings?")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events/summary")) return jsonResponse([]);
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected ${url}`);
    });
    const { result } = renderHook(() => usePlaybackDay("front", "2026-12-22", "Asia/Tokyo"));
    const [from, before] = dayBounds("2026-12-22", "Asia/Tokyo");
    expect(result.current.from).toBe(from);
    expect(result.current.before).toBe(before);
    expect(result.current.timezone).toBe("Asia/Tokyo");
    await waitFor(() => expect(urls.some((u) => u.startsWith("/api/events?"))).toBe(true));
    expect(urls.some((u) => u === `/api/front/recordings?after=${from}&before=${before}`)).toBe(true);
    expect(urls.some((u) => u.startsWith("/api/front/recordings/summary?timezone=Asia%2FTokyo"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/api/recordings/summary?timezone=Asia%2FTokyo&cameras=front"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/api/events/summary?timezone=Asia%2FTokyo"))).toBe(true);
    expect(urls.some((u) => u.startsWith(`/api/review/activity/motion?cameras=front&after=${from}&before=${before}`))).toBe(true);
  });
});
