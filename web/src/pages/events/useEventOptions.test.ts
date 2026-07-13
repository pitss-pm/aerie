import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { groupsFromConfig, mergeOptions, optionsFromEvents, useEventOptions } from "./useEventOptions";
import type { EventRow } from "./useEvents";
import { jsonResponse, stubFetch } from "../../test/helpers";

const base: EventRow = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: "adult",
  start_time: 1_700_000_000,
  end_time: 1_700_000_010,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: ["porch"],
  entered_zones: ["porch", "driveway"],
  has_clip: true,
  has_snapshot: true,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("event option helpers", () => {
  it("collects unique cameras, labels, zones and sub-labels from events", () => {
    const found = optionsFromEvents([
      base,
      { ...base, id: "ev-2", camera: "garage", label: "car", sub_label: null, zones: [], entered_zones: ["driveway", "street"] },
    ]);
    expect(found.cameras).toEqual(["front", "garage"]);
    expect(found.labels).toEqual(["car", "person"]);
    expect(found.subLabels).toEqual(["adult"]);
    expect(found.zones).toEqual(["driveway", "porch", "street"]);
    expect(found.groups).toEqual([]);
  });

  it("merges and sorts options, keeping array identities when nothing is new", () => {
    const a = { cameras: ["front"], labels: ["person"], zones: ["porch"], subLabels: ["adult"], groups: ["outside"] };
    const b = { cameras: ["garage", "front"], labels: ["car"], zones: ["street"], subLabels: [], groups: ["yard"] };
    const merged = mergeOptions(a, b);
    expect(merged).toEqual({
      cameras: ["front", "garage"],
      labels: ["car", "person"],
      zones: ["porch", "street"],
      subLabels: ["adult"],
      groups: ["outside", "yard"],
    });
    const same = mergeOptions(merged, { cameras: ["front"], labels: [], zones: [], subLabels: [], groups: [] });
    expect(same.cameras).toBe(merged.cameras);
    expect(same.labels).toBe(merged.labels);
    expect(same.zones).toBe(merged.zones);
    expect(same.subLabels).toBe(merged.subLabels);
    expect(same.groups).toBe(merged.groups);
  });

  it("reads camera group names from config ordered by order then name", () => {
    expect(
      groupsFromConfig({
        camera_groups: {
          yard: { cameras: ["front"], order: 2 },
          outside: { cameras: ["front", "garage"], order: 1 },
          empty: { cameras: [] },
          alpha: { cameras: ["back"], order: 2 },
        },
      }),
    ).toEqual(["outside", "alpha", "yard"]);
    expect(groupsFromConfig(null)).toEqual([]);
  });
});

describe("useEventOptions", () => {
  it("offers choices from the loaded events without fetching anything", () => {
    const fetchMock = stubFetch(() => {
      throw new Error("should not fetch");
    });
    const { result } = renderHook(() => useEventOptions([base]));
    expect(result.current.options).toEqual({
      cameras: ["front"],
      labels: ["person"],
      zones: ["driveway", "porch"],
      subLabels: ["adult"],
      groups: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads cameras, labels, zones, groups and sub-labels the first time a filter list opens", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([{ name: "front" }, { name: "garage" }]);
      if (url === "/api/labels") return jsonResponse(["person", "car"]);
      if (url === "/api/sub_labels") return jsonResponse(["adult", "delivery"]);
      if (url === "/api/config") {
        return jsonResponse({
          cameras: { front: { zones: { porch: {}, driveway: {} } }, garage: { zones: { street: {} } } },
          camera_groups: { outside: { cameras: ["front", "garage"], order: 1 } },
        });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const { result, rerender } = renderHook(({ events }) => useEventOptions(events), {
      initialProps: { events: [base] as EventRow[] },
    });

    act(() => result.current.loadExtras());
    await waitFor(() => expect(result.current.options.cameras).toEqual(["front", "garage"]));
    expect(result.current.options.labels).toEqual(["car", "person"]);
    expect(result.current.options.zones).toEqual(["driveway", "porch", "street"]);
    expect(result.current.options.subLabels).toEqual(["adult", "delivery"]);
    expect(result.current.options.groups).toEqual(["outside"]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Asking again does not refetch.
    act(() => result.current.loadExtras());
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Options already seen stay when the filtered events no longer include them.
    rerender({
      events: [{ ...base, id: "ev-2", camera: "back", label: "dog", zones: [], entered_zones: ["yard"] }],
    });
    expect(result.current.options.cameras).toEqual(["back", "front", "garage"]);
    expect(result.current.options.labels).toContain("car");
    expect(result.current.options.zones).toContain("street");
    expect(result.current.options.zones).toContain("yard");
  });

  it("prefetches the option lists right away for a deep-linked or active filter", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([{ name: "front" }]);
      if (url === "/api/labels") return jsonResponse(["person"]);
      if (url === "/api/sub_labels") return jsonResponse(["adult"]);
      if (url === "/api/config") return jsonResponse({ cameras: { front: { zones: { porch: {} } } } });
      throw new Error(`unexpected request ${url}`);
    });
    const { result } = renderHook(() => useEventOptions([], { eager: true }));
    await waitFor(() => expect(result.current.options.subLabels).toEqual(["adult"]));
    expect(result.current.options.cameras).toEqual(["front"]);
    expect(result.current.options.zones).toEqual(["porch"]);
    expect(fetchMock).toHaveBeenCalledWith("/api/sub_labels", undefined);
  });

  it("keeps the event choices when the extra lists cannot be read", async () => {
    stubFetch(() => jsonResponse({ message: "not here" }, 404, "Not Found"));
    const { result } = renderHook(() => useEventOptions([base]));
    act(() => result.current.loadExtras());
    await waitFor(() => expect(result.current.options.cameras).toEqual(["front"]));
    expect(result.current.options.labels).toEqual(["person"]);
    expect(result.current.options.zones).toEqual(["driveway", "porch"]);
    expect(result.current.options.subLabels).toEqual(["adult"]);
  });
});
