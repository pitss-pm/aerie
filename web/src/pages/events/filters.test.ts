import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_SORT,
  buildEventsQuery,
  clearFilters,
  emptyFilters,
  filterChips,
  filtersFromQuery,
  filtersToQuery,
  hasActiveFilters,
  hashParam,
  hashQuery,
  parseList,
  parseSortValue,
  patchFilters,
  sortEvents,
  sortValue,
  visibleEvents,
  withoutChip,
  type EventFilters,
} from "./filters";
import type { Event } from "../../types";

const base: Event = {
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
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

const events: Event[] = [
  { ...base, id: "a", camera: "garage", label: "car", sub_label: null, start_time: 300, top_score: 0.7 },
  { ...base, id: "b", camera: "front", label: "person", sub_label: "adult", start_time: 100, top_score: 0.95 },
  { ...base, id: "c", camera: "front", label: "person", sub_label: "child", start_time: 200, top_score: 0.85 },
  { ...base, id: "d", camera: "back", label: "dog", sub_label: null, start_time: 200, top_score: 0.55 },
];

describe("event filter query building", () => {
  it("keeps the plain request when nothing is filtered", () => {
    expect(buildEventsQuery(emptyFilters())).toBe("/api/events?limit=100");
    expect(buildEventsQuery({ ...emptyFilters(), sort: { field: "score", order: "asc" }, page: 3, size: 50 })).toBe(
      "/api/events?limit=100",
    );
  });

  it("sends camera, label, zone, after and before filters to the API", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["front", "back yard"],
      labels: ["person", "car"],
      zones: ["porch"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      subLabels: ["adult"],
    };
    expect(buildEventsQuery(f)).toBe(
      "/api/events?cameras=front,back%20yard&labels=person,car&zones=porch&after=1700000000&before=1700003600&limit=100",
    );
    expect(buildEventsQuery(f, 25)).toBe(
      "/api/events?cameras=front,back%20yard&labels=person,car&zones=porch&after=1700000000&before=1700003600&limit=25",
    );
  });

  it("encodes commas inside a single value so it stays one value", () => {
    expect(buildEventsQuery({ ...emptyFilters(), cameras: ["odd,name"] })).toBe("/api/events?cameras=odd%2Cname&limit=100");
  });

  it("parses lists and ignores blanks and duplicates", () => {
    expect(parseList(" a, b , a ,,")).toEqual(["a", "b"]);
    expect(parseList("all")).toEqual([]);
    expect(parseList("")).toEqual([]);
    expect(parseList(null)).toEqual([]);
  });
});

describe("address bar round trip", () => {
  it("leaves out defaults when writing the query", () => {
    expect(filtersToQuery(emptyFilters())).toBe("");
    expect(filtersToQuery({ ...emptyFilters(), page: 1, size: DEFAULT_PAGE_SIZE, sort: DEFAULT_SORT })).toBe("");
  });

  it("round trips every filter, sort, page and size", () => {
    const f: EventFilters = {
      cameras: ["cam0", "front"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      sort: { field: "score", order: "asc" },
      page: 3,
      size: 50,
    };
    const query = filtersToQuery(f);
    expect(query).toContain("cameras=cam0,front");
    expect(query).toContain("labels=person");
    expect(query).toContain("zones=porch");
    expect(query).toContain("sub_label=adult");
    expect(query).toContain("after=1700000000");
    expect(query).toContain("before=1700003600");
    expect(query).toContain("min_score=0.8");
    expect(query).toContain("sort=score:asc");
    expect(query).toContain("page=3");
    expect(query).toContain("size=50");
    expect(filtersFromQuery(query)).toEqual(f);
  });

  it("accepts single value synonyms and ignores bad parameters", () => {
    const f = filtersFromQuery("camera=front&label=person&zone=porch&after=abc&before=-5&page=0&size=33&sort=bogus");
    expect(f.cameras).toEqual(["front"]);
    expect(f.labels).toEqual(["person"]);
    expect(f.zones).toEqual(["porch"]);
    expect(f.after).toBeUndefined();
    expect(f.before).toBeUndefined();
    expect(f.page).toBe(1);
    expect(f.size).toBe(DEFAULT_PAGE_SIZE);
    expect(f.sort).toEqual(DEFAULT_SORT);
    expect(filtersFromQuery("?min_score=2&subLabels=adult")).toMatchObject({ minScore: 1, subLabels: ["adult"] });
  });

  it("defaults the order of a sort field by what makes sense", () => {
    expect(filtersFromQuery("sort=score").sort).toEqual({ field: "score", order: "desc" });
    expect(filtersFromQuery("sort=time").sort).toEqual({ field: "time", order: "desc" });
    expect(filtersFromQuery("sort=camera").sort).toEqual({ field: "camera", order: "asc" });
    expect(filtersFromQuery("sort=label").sort).toEqual({ field: "label", order: "asc" });
    expect(parseSortValue("label:desc")).toEqual({ field: "label", order: "desc" });
    expect(sortValue({ field: "label", order: "desc" })).toBe("label:desc");
  });

  it("reads the query and parameters out of a hash route", () => {
    expect(hashQuery("#/events?cameras=cam0&event=abc")).toBe("cameras=cam0&event=abc");
    expect(hashQuery("#/events")).toBe("");
    expect(hashParam("#/events?cameras=cam0&event=abc", "event")).toBe("abc");
    expect(hashParam("#/events", "event")).toBeUndefined();
  });
});

describe("filter state changes", () => {
  it("knows when filters are active", () => {
    expect(hasActiveFilters(emptyFilters())).toBe(false);
    expect(hasActiveFilters({ ...emptyFilters(), sort: { field: "score", order: "asc" }, page: 4 })).toBe(false);
    expect(hasActiveFilters({ ...emptyFilters(), cameras: ["cam0"] })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), after: 10 })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), minScore: 0.5 })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), subLabels: ["adult"] })).toBe(true);
  });

  it("resets to page one when a filter is patched", () => {
    const f: EventFilters = { ...emptyFilters(), page: 4, sort: { field: "camera", order: "asc" } };
    expect(patchFilters(f, { labels: ["person"] })).toMatchObject({ page: 1, labels: ["person"], sort: f.sort });
  });

  it("clears filters but keeps the chosen sort and page size", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 10,
      before: 20,
      minScore: 0.8,
      sort: { field: "score", order: "asc" },
      page: 3,
      size: 50,
    };
    expect(clearFilters(f)).toEqual({
      ...emptyFilters(),
      sort: { field: "score", order: "asc" },
      size: 50,
    });
  });
});

describe("filter chips", () => {
  it("describes every active filter", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
    };
    const chips = filterChips(f);
    expect(chips.map((c) => c.key)).toEqual(["camera:cam0", "label:person", "zone:porch", "subLabel:adult", "after", "before", "minScore"]);
    expect(chips.find((c) => c.kind === "camera")?.label).toBe("Camera: cam0");
    expect(chips.find((c) => c.kind === "label")?.label).toBe("Label: person");
    expect(chips.find((c) => c.kind === "zone")?.label).toBe("Zone: porch");
    expect(chips.find((c) => c.kind === "subLabel")?.label).toBe("Sub-label: adult");
    expect(chips.find((c) => c.kind === "after")?.label).toMatch(/^From /);
    expect(chips.find((c) => c.kind === "before")?.label).toMatch(/^Until /);
    expect(chips.find((c) => c.kind === "minScore")?.label).toBe("Score ≥ 80%");
    expect(filterChips(emptyFilters())).toEqual([]);
  });

  it("removes one chip at a time and goes to the first page", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0", "front"],
      labels: ["person"],
      after: 100,
      before: 200,
      minScore: 0.7,
      page: 5,
    };
    const chips = filterChips(f);
    const camera = chips.find((c) => c.key === "camera:cam0")!;
    expect(withoutChip(f, camera)).toMatchObject({ cameras: ["front"], labels: ["person"], page: 1, after: 100, minScore: 0.7 });
    expect(withoutChip(f, chips.find((c) => c.kind === "after")!)).toMatchObject({ after: undefined, before: 200 });
    expect(withoutChip(f, chips.find((c) => c.kind === "before")!)).toMatchObject({ after: 100, before: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "minScore")!)).toMatchObject({ minScore: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "label")!)).toMatchObject({ labels: [] });
  });
});

describe("sorting and client-side filters", () => {
  it("sorts by time both ways and puts ties newest first", () => {
    expect(sortEvents(events, { field: "time", order: "desc" }).map((e) => e.id)).toEqual(["a", "c", "d", "b"]);
    expect(sortEvents(events, { field: "time", order: "asc" }).map((e) => e.id)).toEqual(["b", "c", "d", "a"]);
  });

  it("sorts by score, camera and label with a stable tiebreak", () => {
    expect(sortEvents(events, { field: "score", order: "desc" }).map((e) => e.id)).toEqual(["b", "c", "a", "d"]);
    expect(sortEvents(events, { field: "score", order: "asc" }).map((e) => e.id)).toEqual(["d", "a", "c", "b"]);
    expect(sortEvents(events, { field: "camera", order: "asc" }).map((e) => e.id)).toEqual(["d", "c", "b", "a"]);
    expect(sortEvents(events, { field: "camera", order: "desc" }).map((e) => e.id)).toEqual(["a", "c", "b", "d"]);
    expect(sortEvents(events, { field: "label", order: "asc" }).map((e) => e.id)).toEqual(["a", "d", "b", "c"]);
    expect(sortEvents(events, { field: "label", order: "desc" }).map((e) => e.id)).toEqual(["c", "b", "d", "a"]);
    // The input array is left alone.
    expect(events.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("filters by minimum top score and sub-labels before sorting", () => {
    const filtered = visibleEvents(events, {
      minScore: 0.8,
      subLabels: ["adult"],
      sort: { field: "time", order: "desc" },
    });
    expect(filtered.map((e) => e.id)).toEqual(["b"]);
    const scored = visibleEvents(events, { subLabels: [], sort: { field: "score", order: "desc" } });
    expect(scored.map((e) => e.id)).toEqual(["b", "c", "a", "d"]);
    expect(visibleEvents(events, { minScore: 0.9, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual(["b"]);
  });
});
