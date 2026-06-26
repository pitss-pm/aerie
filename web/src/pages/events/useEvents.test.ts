import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { LIVE_REFRESH_MS, useEventList, type EventRow } from "./useEvents";
import { emptyFilters, type EventFilters } from "./filters";
import { jsonResponse, stubFetch } from "../../test/helpers";

const person: EventRow = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: null,
  start_time: 1_700_000_000,
  end_time: 1_700_000_010,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

const car: EventRow = { ...person, id: "ev-2", camera: "garage", label: "car" };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useEventList", () => {
  it("loads the events for the filters and hides the previous filter's rows while the next load runs", async () => {
    const pending: { url: string; resolve: (r: Response) => void }[] = [];
    const fetchMock = stubFetch(
      (url) =>
        new Promise<Response>((resolve) => {
          pending.push({ url, resolve });
        }),
    );

    const { result, rerender } = renderHook(({ filters }: { filters: EventFilters }) => useEventList(filters, false), {
      initialProps: { filters: emptyFilters() },
    });

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(pending[0].url).toBe("/api/events?limit=100");

    await act(async () => {
      pending[0].resolve(jsonResponse([person]));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.data).toEqual([person]));
    expect(result.current.loading).toBe(false);

    rerender({ filters: { ...emptyFilters(), cameras: ["garage"], labels: ["car"], after: 10 } });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
    expect(pending[1].url).toBe("/api/events?cameras=garage&labels=car&after=10&limit=100");

    await act(async () => {
      pending[1].resolve(jsonResponse([car]));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.data).toEqual([car]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
  });

  it("polls while live updates are on and stops when paused", async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchMock = stubFetch(() => jsonResponse([{ ...person, id: `ev-${++n}` }]));
    const { result, rerender, unmount } = renderHook(
      ({ live }: { live: boolean }) => useEventList(emptyFilters(), live),
      { initialProps: { live: true } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data?.map((e) => e.id)).toEqual(["ev-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.data?.map((e) => e.id)).toEqual(["ev-2"]);

    // Pausing refreshes once more, then stops the timer.
    rerender({ live: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    rerender({ live: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS * 2);
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("reports an error, stays not loading, and recovers on reload", async () => {
    let fail = true;
    stubFetch(() =>
      fail ? jsonResponse({ message: "events are down" }, 500, "Internal Server Error") : jsonResponse([person]),
    );
    const { result } = renderHook(() => useEventList(emptyFilters(), false));

    await waitFor(() => expect(result.current.error).toBe("events are down"));
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);

    fail = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toEqual([person]));
    expect(result.current.error).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });
});
