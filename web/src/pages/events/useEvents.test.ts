import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { LIVE_REFRESH_MS, totalFromHeader, useEventList, type EventRow } from "./useEvents";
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
  it("loads one page for the filters and hides the previous filter's rows while the next load runs", async () => {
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
    expect(pending[0].url).toBe("/api/events?limit=20");

    await act(async () => {
      pending[0].resolve(jsonResponse([person], 200, "OK", { "X-Total-Count": "373" }));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.data).toEqual([person]));
    expect(result.current.total).toBe(373);
    expect(result.current.loading).toBe(false);

    rerender({ filters: { ...emptyFilters(), cameras: ["garage"], labels: ["car"], after: 10, sort: { field: "score", order: "desc" } } });
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(true);
    // A non-default sort first asks for the newest events of the same filters.
    expect(pending[1].url).toBe("/api/events?cameras=garage&labels=car&after=10&limit=100");
    await act(async () => {
      pending[1].resolve(jsonResponse([car], 200, "OK", { "X-Total-Count": "1" }));
      await Promise.resolve();
    });
    await waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[2].url).toBe(
      "/api/events?cameras=garage&labels=car&after=10&sort=score:desc&limit=20",
    );

    await act(async () => {
      pending[2].resolve(jsonResponse([car], 200, "OK", { "X-Total-Count": "1" }));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.data).toEqual([car]));
    expect(result.current.total).toBe(1);
    expect(result.current.newest).toEqual([car]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.loading).toBe(false);
  });

  it("asks the server for the next page offset and falls back when there is no total header", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?offset=20&limit=20") return jsonResponse([car]);
      if (url === "/api/events?limit=20") return jsonResponse([person], 200, "OK", { "X-Total-Count": "21" });
      throw new Error(`unexpected ${url}`);
    });
    const { result, rerender } = renderHook(({ filters }: { filters: EventFilters }) => useEventList(filters, false), {
      initialProps: { filters: emptyFilters() },
    });
    await waitFor(() => expect(result.current.total).toBe(21));
    rerender({ filters: { ...emptyFilters(), page: 2 } });
    await waitFor(() => expect(result.current.data).toEqual([car]));
    // No header: the page's received count plus its offset is the fallback.
    expect(result.current.total).toBe(21);
    expect(fetchMock).toHaveBeenCalledWith("/api/events?offset=20&limit=20", undefined);
    expect(totalFromHeader(undefined, 20, 1)).toBe(21);
    expect(totalFromHeader({ get: () => "nan" } as unknown as Headers, 0, 4)).toBe(4);
  });

  it("polls while live updates are on, refreshes on focus and stops when paused", async () => {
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

    // Focus refreshes right away while live.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Pausing refreshes once more, then stops the timer and focus refresh.
    rerender({ live: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS * 3);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    rerender({ live: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS * 2);
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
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
