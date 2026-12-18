import { afterEach, describe, expect, it } from "vitest";
import {
  COLUMNS_STORAGE_KEY,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SORT,
  VIEW_STORAGE_KEY,
  buildEventsQuery,
  clearFilters,
  emptyFilters,
  eventIdFromHash,
  eventsHash,
  filterChips,
  filtersFromQuery,
  filtersToQuery,
  hasActiveFilters,
  hashParam,
  hashQuery,
  initialFiltersFromHash,
  parseList,
  parseSortValue,
  patchFilters,
  rangeToBounds,
  sortEvents,
  sortValue,
  storeView,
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
  { ...base, id: "a", camera: "garage", label: "car", sub_label: null, start_time: 300, top_score: 0.7, has_clip: false },
  { ...base, id: "b", camera: "front", label: "person", sub_label: "adult", start_time: 100, top_score: 0.95 },
  { ...base, id: "c", camera: "front", label: "person", sub_label: "child", start_time: 200, top_score: 0.85, has_snapshot: false },
  { ...base, id: "d", camera: "back", label: "dog", sub_label: null, start_time: 200, top_score: 0.55, has_clip: false, has_snapshot: false },
];

afterEach(() => {
  localStorage.clear();
});

describe("event filter query building", () => {
  it("requests one page of the default size when nothing is filtered", () => {
    expect(buildEventsQuery(emptyFilters())).toBe("/api/events?limit=20");
    expect(buildEventsQuery({ ...emptyFilters(), sort: { field: "score", order: "asc" }, page: 3, size: 50 })).toBe(
      "/api/events?sort=score:asc&offset=100&limit=50",
    );
  });

  it("sends every server-side filter, sort and page to the API", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["front", "back yard"],
      labels: ["person", "car"],
      zones: ["porch"],
      groups: ["outside"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      maxScore: 0.95,
      hasClip: true,
      hasSnapshot: false,
      subLabels: ["adult"],
      sort: { field: "score", order: "asc" },
    };
    expect(buildEventsQuery(f)).toBe(
      "/api/events?cameras=front,back%20yard&labels=person,car&zones=porch&groups=outside&sub_labels=adult&after=1700000000&before=1700003600&min_score=0.8&max_score=0.95&has_clip=1&has_snapshot=0&sort=score:asc&limit=20",
    );
    expect(buildEventsQuery(f, { limit: 25, offset: 50 })).toBe(
      "/api/events?cameras=front,back%20yard&labels=person,car&zones=porch&groups=outside&sub_labels=adult&after=1700000000&before=1700003600&min_score=0.8&max_score=0.95&has_clip=1&has_snapshot=0&sort=score:asc&offset=50&limit=25",
    );
  });

  it("encodes commas inside a single value so it stays one value", () => {
    expect(buildEventsQuery({ ...emptyFilters(), cameras: ["odd,name"] })).toBe(
      "/api/events?cameras=odd%2Cname&limit=20",
    );
  });

  it("sends the face person filter to the API and round trips it in the URL", () => {
    expect(buildEventsQuery({ ...emptyFilters(), face: "p 1" })).toBe("/api/events?face=p%201&limit=20");
    expect(buildEventsQuery({ ...emptyFilters(), face: "p1", cameras: ["front"], after: 1700000000 })).toBe(
      "/api/events?cameras=front&face=p1&after=1700000000&limit=20",
    );
    expect(filtersToQuery({ ...emptyFilters(), face: "p1" })).toBe("face=p1");
    expect(filtersToQuery({ ...emptyFilters(), face: "p 1" })).toBe("face=p%201");
    const parsed = filtersFromQuery("face=p1");
    expect(parsed.face).toBe("p1");
    expect(filtersFromQuery("face=").face).toBeUndefined();
    expect(filtersFromQuery("face=%20%20").face).toBeUndefined();
    expect(filtersFromQuery("face=p1&face=all").face).toBe("p1");
    expect(filtersFromQuery(filtersToQuery({ ...emptyFilters(), face: "p1", labels: ["person"] }))).toMatchObject({
      face: "p1",
      labels: ["person"],
    });
    expect(hasActiveFilters({ ...emptyFilters(), face: "p1" })).toBe(true);
    expect(clearFilters({ ...emptyFilters(), face: "p1", labels: ["person"] }).face).toBeUndefined();
    expect(eventsHash("", { ...emptyFilters(), face: "p1" })).toBe("#/events?face=p1");
    // Face stays canonical and is not duplicated as an extra parameter.
    expect(eventsHash("#/events?face=p1&foo=bar", { ...emptyFilters(), face: "p1" }, "ev-1")).toBe(
      "#/events?face=p1&foo=bar&event=ev-1",
    );
  });

  it("names the face chip, removes it and falls back to Unknown", () => {
    const filters = { ...emptyFilters(), face: "p1" };
    const chips = filterChips(filters, {}, "Alex");
    expect(chips).toEqual([{ key: "face:p1", kind: "face", value: "p1", label: "Face: Alex" }]);
    expect(filterChips(filters)[0].label).toBe("Face: Unknown");
    expect(withoutChip(filters, chips[0])).toMatchObject({ face: undefined, page: 1 });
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

  it("round trips every filter, sort, page, size and view", () => {
    const f: EventFilters = {
      cameras: ["cam0", "front"],
      labels: ["person"],
      zones: ["porch"],
      groups: ["outside"],
      face: "p1",
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      maxScore: 0.5,
      hasClip: true,
      hasSnapshot: false,
      sort: { field: "score", order: "asc" },
      page: 3,
      size: 50,
      view: "grid",
      columns: 6,
    };
    const query = filtersToQuery(f);
    expect(query).toContain("cameras=cam0,front");
    expect(query).toContain("labels=person");
    expect(query).toContain("zones=porch");
    expect(query).toContain("group=outside");
    expect(query).toContain("face=p1");
    expect(query).toContain("sub_label=adult");
    expect(query).toContain("after=1700000000");
    expect(query).toContain("before=1700003600");
    expect(query).toContain("min_score=0.8");
    expect(query).toContain("max_score=0.5");
    expect(query).toContain("has_clip=1");
    expect(query).toContain("has_snapshot=0");
    expect(query).toContain("sort=score:asc");
    expect(query).toContain("page=3");
    expect(query).toContain("size=50");
    expect(query).toContain("view=grid");
    expect(query).toContain("columns=6");
    expect(filtersFromQuery(query)).toEqual(f);
  });

  it("accepts short names, single value synonyms and ignores bad parameters", () => {
    const f = filtersFromQuery(
      "camera=front&label=person&zone=porch&group=outside&sub_labels=adult&after=abc&before=-5&page=0&size=33&sort=bogus&has_clip=yes&has_snapshot=false&max_score=0.4&view=grid&columns=9",
    );
    expect(f.cameras).toEqual(["front"]);
    expect(f.labels).toEqual(["person"]);
    expect(f.zones).toEqual(["porch"]);
    expect(f.groups).toEqual(["outside"]);
    expect(f.subLabels).toEqual(["adult"]);
    expect(f.after).toBeUndefined();
    expect(f.before).toBeUndefined();
    expect(f.minScore).toBeUndefined();
    expect(f.maxScore).toBe(0.4);
    expect(f.hasClip).toBe(true);
    expect(f.hasSnapshot).toBe(false);
    expect(f.page).toBe(1);
    expect(f.size).toBe(DEFAULT_PAGE_SIZE);
    expect(f.sort).toEqual(DEFAULT_SORT);
    // 9 columns is out of range and ignored.
    expect(f.view).toBe("grid");
    expect(f.columns).toBe(4);
    expect(filtersFromQuery("?min_score=2&subLabels=adult&columns=8")).toMatchObject({
      minScore: 1,
      subLabels: ["adult"],
      columns: 8,
    });
    expect(filtersFromQuery("has_clip=0&has_snapshot=1")).toMatchObject({ hasClip: false, hasSnapshot: true });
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

  it("reads the open event from event, event_id and id aliases", () => {
    expect(eventIdFromHash("#/events?event=ev-1")).toBe("ev-1");
    expect(eventIdFromHash("#/events?event_id=ev-2")).toBe("ev-2");
    expect(eventIdFromHash("#/events?id=ev-3")).toBe("ev-3");
    expect(eventIdFromHash("#/events?event=ev-1&id=ev-3")).toBe("ev-1");
    expect(eventIdFromHash("#/events")).toBeUndefined();
  });

  it("keeps parameters the page does not own when writing the hash", () => {
    const f: EventFilters = { ...emptyFilters(), cameras: ["front"], labels: ["person"] };
    expect(eventsHash("#/events?cameras=old&foo=bar&event_id=ev-9", f, "ev-1")).toBe(
      "#/events?cameras=front&labels=person&foo=bar&event=ev-1",
    );
    // Short aliases are replaced by the canonical event parameter.
    expect(eventsHash("#/events?id=ev-9", emptyFilters(), "ev-9")).toBe("#/events?event=ev-9");
    expect(eventsHash("#/events", emptyFilters())).toBe("#/events");
  });

  it("reads the stored view and columns when the URL does not name them", () => {
    storeView("grid", 6);
    expect(localStorage.getItem(VIEW_STORAGE_KEY)).toBe("grid");
    expect(localStorage.getItem(COLUMNS_STORAGE_KEY)).toBe("6");
    expect(initialFiltersFromHash("#/events?cameras=front")).toMatchObject({ view: "grid", columns: 6 });
    // An explicit URL wins over storage.
    expect(initialFiltersFromHash("#/events?view=summary&columns=3")).toMatchObject({
      view: "summary",
      columns: 3,
    });
  });
});

describe("filter state changes", () => {
  it("knows when filters are active", () => {
    expect(hasActiveFilters(emptyFilters())).toBe(false);
    expect(hasActiveFilters({ ...emptyFilters(), sort: { field: "score", order: "asc" }, page: 4 })).toBe(false);
    expect(hasActiveFilters({ ...emptyFilters(), view: "grid", columns: 6 })).toBe(false);
    expect(hasActiveFilters({ ...emptyFilters(), cameras: ["cam0"] })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), groups: ["outside"] })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), after: 10 })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), minScore: 0.5 })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), maxScore: 0.5 })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), hasClip: false })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), hasSnapshot: true })).toBe(true);
    expect(hasActiveFilters({ ...emptyFilters(), subLabels: ["adult"] })).toBe(true);
  });

  it("resets to page one when a filter is patched", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      page: 4,
      sort: { field: "camera", order: "asc" },
      view: "grid",
      columns: 6,
    };
    expect(patchFilters(f, { labels: ["person"] })).toMatchObject({
      page: 1,
      labels: ["person"],
      sort: f.sort,
      view: "grid",
      columns: 6,
    });
  });

  it("clears filters but keeps the chosen sort, page size, view and columns", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0"],
      labels: ["person"],
      zones: ["porch"],
      groups: ["outside"],
      subLabels: ["adult"],
      after: 10,
      before: 20,
      minScore: 0.8,
      maxScore: 0.5,
      hasClip: true,
      hasSnapshot: false,
      sort: { field: "score", order: "asc" },
      page: 3,
      size: 50,
      view: "grid",
      columns: 6,
    };
    expect(clearFilters(f)).toEqual({
      ...emptyFilters(),
      sort: { field: "score", order: "asc" },
      size: 50,
      view: "grid",
      columns: 6,
    });
  });

  it("swaps an inverted range and keeps one-ended ranges", () => {
    expect(rangeToBounds(100, 200)).toEqual({ after: 100, before: 200 });
    expect(rangeToBounds(200, 100)).toEqual({ after: 100, before: 200 });
    expect(rangeToBounds(100, 100)).toEqual({ after: 100, before: 100 });
    expect(rangeToBounds(100, undefined)).toEqual({ after: 100, before: undefined });
    expect(rangeToBounds(undefined, 200)).toEqual({ after: undefined, before: 200 });
    expect(rangeToBounds(null, null)).toEqual({ after: undefined, before: undefined });
  });
});

describe("filter chips", () => {
  it("describes every active filter", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0"],
      groups: ["outside"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      maxScore: 0.5,
      hasClip: true,
      hasSnapshot: false,
    };
    const chips = filterChips(f);
    expect(chips.map((c) => c.key)).toEqual([
      "camera:cam0",
      "group:outside",
      "label:person",
      "zone:porch",
      "subLabel:adult",
      "after",
      "before",
      "minScore",
      "maxScore",
      "hasClip",
      "hasSnapshot",
    ]);
    expect(chips.find((c) => c.kind === "camera")?.label).toBe("Camera: cam0");
    expect(chips.find((c) => c.kind === "group")?.label).toBe("Group: outside");
    expect(chips.find((c) => c.kind === "label")?.label).toBe("Label: person");
    expect(chips.find((c) => c.kind === "zone")?.label).toBe("Zone: porch");
    expect(chips.find((c) => c.kind === "subLabel")?.label).toBe("Sub-label: adult");
    expect(chips.find((c) => c.kind === "after")?.label).toMatch(/^From /);
    expect(chips.find((c) => c.kind === "before")?.label).toMatch(/^Until /);
    expect(chips.find((c) => c.kind === "minScore")?.label).toBe("Score ≥ 80%");
    expect(chips.find((c) => c.kind === "maxScore")?.label).toBe("Score ≤ 50%");
    expect(chips.find((c) => c.kind === "hasClip")?.label).toBe("Has clip: Yes");
    expect(chips.find((c) => c.kind === "hasSnapshot")?.label).toBe("Has snapshot: No");
    expect(filterChips(emptyFilters())).toEqual([]);
  });

  it("removes one chip at a time and goes to the first page", () => {
    const f: EventFilters = {
      ...emptyFilters(),
      cameras: ["cam0", "front"],
      groups: ["outside", "yard"],
      labels: ["person"],
      after: 100,
      before: 200,
      minScore: 0.7,
      maxScore: 0.9,
      hasClip: true,
      hasSnapshot: false,
      page: 5,
    };
    const chips = filterChips(f);
    const camera = chips.find((c) => c.key === "camera:cam0")!;
    expect(withoutChip(f, camera)).toMatchObject({ cameras: ["front"], labels: ["person"], page: 1, after: 100, minScore: 0.7 });
    expect(withoutChip(f, chips.find((c) => c.kind === "group")!)).toMatchObject({ groups: ["yard"] });
    expect(withoutChip(f, chips.find((c) => c.kind === "after")!)).toMatchObject({ after: undefined, before: 200 });
    expect(withoutChip(f, chips.find((c) => c.kind === "before")!)).toMatchObject({ after: 100, before: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "minScore")!)).toMatchObject({ minScore: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "maxScore")!)).toMatchObject({ maxScore: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "hasClip")!)).toMatchObject({ hasClip: undefined });
    expect(withoutChip(f, chips.find((c) => c.kind === "hasSnapshot")!)).toMatchObject({ hasSnapshot: undefined });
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

  it("filters by score range, sub-labels and media flags before sorting", () => {
    const filtered = visibleEvents(events, {
      minScore: 0.8,
      subLabels: ["adult"],
      sort: { field: "time", order: "desc" },
    });
    expect(filtered.map((e) => e.id)).toEqual(["b"]);
    const scored = visibleEvents(events, { subLabels: [], sort: { field: "score", order: "desc" } });
    expect(scored.map((e) => e.id)).toEqual(["b", "c", "a", "d"]);
    expect(visibleEvents(events, { minScore: 0.9, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual(["b"]);
    expect(visibleEvents(events, { maxScore: 0.6, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual(["d"]);
    expect(visibleEvents(events, { hasClip: true, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual([
      "c",
      "b",
    ]);
    expect(visibleEvents(events, { hasClip: false, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual([
      "a",
      "d",
    ]);
    expect(visibleEvents(events, { hasSnapshot: false, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual([
      "c",
      "d",
    ]);
    expect(visibleEvents(events, { hasSnapshot: true, subLabels: [], sort: DEFAULT_SORT }).map((e) => e.id)).toEqual([
      "a",
      "b",
    ]);
  });
});
