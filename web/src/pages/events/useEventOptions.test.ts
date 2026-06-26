import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { mergeOptions, optionsFromEvents, useEventOptions } from "./useEventOptions";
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
  });

  it("merges and sorts options, keeping array identities when nothing is new", () => {
    const a = { cameras: ["front"], labels: ["person"], zones: ["porch"], subLabels: ["adult"] };
    const b = { cameras: ["garage", "front"], labels: ["car"], zones: ["street"], subLabels: [] };
    const merged = mergeOptions(a, b);
    expect(merged).toEqual({
      cameras: ["front", "garage"],
      labels: ["car", "person"],
      zones: ["porch", "street"],
      subLabels: ["adult"],
    });
    const same = mergeOptions(merged, { cameras: ["front"], labels: [], zones: [], subLabels: [] });
    expect(same.cameras).toBe(merged.cameras);
    expect(same.labels).toBe(merged.labels);
    expect(same.zones).toBe(merged.zones);
    expect(same.subLabels).toBe(merged.subLabels);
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
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads cameras, labels and zone names the first time a filter list opens", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([{ name: "front" }, { name: "garage" }]);
      if (url === "/api/labels") return jsonResponse(["person", "car"]);
      if (url === "/api/config") {
        return jsonResponse({ cameras: { front: { zones: { porch: {}, driveway: {} } }, garage: { zones: { street: {} } } } });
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
    expect(result.current.options.subLabels).toEqual(["adult"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Asking again does not refetch.
    act(() => result.current.loadExtras());
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Options already seen stay when the filtered events no longer include them.
    rerender({ events: [{ ...base, id: "ev-2", camera: "back", label: "dog", zones: [], entered_zones: ["yard"] }] });
    expect(result.current.options.cameras).toEqual(["back", "front", "garage"]);
    expect(result.current.options.labels).toContain("car");
    expect(result.current.options.zones).toContain("street");
    expect(result.current.options.zones).toContain("yard");
  });

  it("keeps the event choices when the extra lists cannot be read", async () => {
    stubFetch(() => jsonResponse({ message: "not here" }, 404, "Not Found"));
    const { result } = renderHook(() => useEventOptions([base]));
    act(() => result.current.loadExtras());
    await waitFor(() => expect(result.current.options.cameras).toEqual(["front"]));
    expect(result.current.options.labels).toEqual(["person"]);
    expect(result.current.options.zones).toEqual(["driveway", "porch"]);
  });
});
