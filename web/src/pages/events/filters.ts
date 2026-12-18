// What the Events page filters, sorts and keeps in the address bar. Everything
// here is pure so the query strings, chips and ordering can be tested without
// rendering the page.

import type { Event } from "../../types";
import { dateTimeOf, type UiConfig } from "./format";

export type SortField = "time" | "score" | "camera" | "label";
export type SortOrder = "asc" | "desc";
export type EventSort = { field: SortField; order: SortOrder };
export type EventView = "table" | "grid" | "summary";

export type EventFilters = {
  cameras: string[];
  labels: string[];
  zones: string[];
  subLabels: string[];
  groups: string[]; // camera groups by name, resolved by the API
  face?: string; // person id from the face library
  after?: number; // unix seconds
  before?: number; // unix seconds
  minScore?: number; // 0..1, applied to top_score
  maxScore?: number; // 0..1
  hasClip?: boolean;
  hasSnapshot?: boolean;
  sort: EventSort;
  page: number; // 1 based
  size: number;
  view: EventView;
  columns: number;
};

// EVENT_LIMIT is the API's largest default page; the UI asks for its page size.
export const EVENT_LIMIT = 100;
export const DEFAULT_PAGE_SIZE = 20;
export const PAGE_SIZES = [10, 20, 50, 100];
export const MIN_SCORES = [0.5, 0.7, 0.8, 0.9];
export const DEFAULT_VIEW: EventView = "table";
export const EVENT_VIEWS: EventView[] = ["table", "grid", "summary"];
export const DEFAULT_COLUMNS = 4;
export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 8;
export const VIEW_STORAGE_KEY = "aerie-events-view";
export const COLUMNS_STORAGE_KEY = "aerie-events-columns";

export const DEFAULT_SORT: EventSort = { field: "time", order: "desc" };
const SORT_FIELDS: SortField[] = ["time", "score", "camera", "label"];

export const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: "time:desc", label: "Newest first" },
  { value: "time:asc", label: "Oldest first" },
  { value: "score:desc", label: "Highest score" },
  { value: "score:asc", label: "Lowest score" },
  { value: "camera:asc", label: "Camera A–Z" },
  { value: "camera:desc", label: "Camera Z–A" },
  { value: "label:asc", label: "Label A–Z" },
  { value: "label:desc", label: "Label Z–A" },
];

export function sortValue(sort: EventSort): string {
  return `${sort.field}:${sort.order}`;
}

export function parseSortValue(value: string): EventSort {
  const [field, order] = value.split(":");
  return parseSort(field ? `${field}:${order ?? ""}` : null);
}

export function emptyFilters(): EventFilters {
  return {
    cameras: [],
    labels: [],
    zones: [],
    subLabels: [],
    groups: [],
    sort: { ...DEFAULT_SORT },
    page: 1,
    size: DEFAULT_PAGE_SIZE,
    view: DEFAULT_VIEW,
    columns: DEFAULT_COLUMNS,
  };
}

// parseList reads "a,b" (or "all") into unique trimmed values.
export function parseList(raw: string | null | undefined): string[] {
  if (!raw || raw === "all") return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

function parseTime(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseBool(raw: string | null | undefined): boolean | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return undefined;
}

function boolValue(v: boolean | undefined): string | undefined {
  return v === undefined ? undefined : v ? "1" : "0";
}

function parseSort(raw: string | null | undefined): EventSort {
  if (!raw) return { ...DEFAULT_SORT };
  const [fieldRaw, orderRaw] = raw.split(":");
  const field = SORT_FIELDS.includes(fieldRaw as SortField) ? (fieldRaw as SortField) : DEFAULT_SORT.field;
  const fallback: SortOrder = field === "camera" || field === "label" ? "asc" : "desc";
  const order: SortOrder = orderRaw === "asc" || orderRaw === "desc" ? orderRaw : fallback;
  return { field, order };
}

function parseView(raw: string | null | undefined): EventView | undefined {
  return EVENT_VIEWS.includes(raw as EventView) ? (raw as EventView) : undefined;
}

function parseColumns(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= MIN_COLUMNS && n <= MAX_COLUMNS ? n : undefined;
}

export function readStoredView(): { view?: EventView; columns?: number } {
  if (typeof localStorage === "undefined") return {};
  try {
    return {
      view: parseView(localStorage.getItem(VIEW_STORAGE_KEY)),
      columns: parseColumns(localStorage.getItem(COLUMNS_STORAGE_KEY)),
    };
  } catch {
    return {};
  }
}

export function storeView(view: EventView, columns: number) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, view);
    localStorage.setItem(COLUMNS_STORAGE_KEY, String(columns));
  } catch {
    // private mode or full storage: the view still lives in the URL
  }
}

// hashQuery returns the query part of a hash route such as "#/events?camera=a".
export function hashQuery(hash: string): string {
  const i = hash.indexOf("?");
  return i === -1 ? "" : hash.slice(i + 1);
}

export function hashParam(hash: string, name: string): string | undefined {
  const value = new URLSearchParams(hashQuery(hash)).get(name);
  return value ? value : undefined;
}

// eventIdFromHash reads the open event, accepting both the id and event_id
// query aliases.
export function eventIdFromHash(hash: string): string | undefined {
  return hashParam(hash, "event") ?? hashParam(hash, "event_id") ?? hashParam(hash, "id");
}

// filtersFromQuery reads the address bar parameters. Single-value synonyms
// ("camera", "label", "zone") and short names are accepted too.
export function filtersFromQuery(input: string | URLSearchParams): EventFilters {
  const p = typeof input === "string" ? new URLSearchParams(input.replace(/^\?/, "")) : input;
  const f = emptyFilters();
  f.cameras = parseList(p.get("cameras") ?? p.get("camera"));
  f.labels = parseList(p.get("labels") ?? p.get("label"));
  f.zones = parseList(p.get("zones") ?? p.get("zone"));
  f.subLabels = parseList(p.get("sub_label") ?? p.get("subLabels") ?? p.get("sub_labels"));
  f.groups = parseList(p.get("groups") ?? p.get("group"));
  const face = p.get("face")?.trim();
  if (face) f.face = face;
  f.after = parseTime(p.get("after"));
  f.before = parseTime(p.get("before"));
  const min = Number(p.get("min_score"));
  if (p.get("min_score") !== null && Number.isFinite(min) && min > 0) f.minScore = Math.min(min, 1);
  const max = Number(p.get("max_score"));
  if (p.get("max_score") !== null && Number.isFinite(max) && max >= 0 && max < 1) f.maxScore = Math.max(max, 0);
  f.hasClip = parseBool(p.get("has_clip"));
  f.hasSnapshot = parseBool(p.get("has_snapshot"));
  f.sort = parseSort(p.get("sort"));
  const page = Number(p.get("page"));
  if (Number.isInteger(page) && page > 0) f.page = page;
  const size = Number(p.get("size"));
  if (PAGE_SIZES.includes(size)) f.size = size;
  const view = parseView(p.get("view"));
  if (view) f.view = view;
  const columns = parseColumns(p.get("columns"));
  if (columns) f.columns = columns;
  return f;
}

// initialFiltersFromHash parses the query and fills a view or column count the
// URL does not name from the stored preference.
export function initialFiltersFromHash(hash: string): EventFilters {
  const p = new URLSearchParams(hashQuery(hash));
  const f = filtersFromQuery(p);
  const stored = readStoredView();
  if (p.get("view") === null && stored.view) f.view = stored.view;
  if (p.get("columns") === null && stored.columns) f.columns = stored.columns;
  return f;
}

// keys that the Events page owns when it writes the address bar.
const OWNED_KEYS = new Set([
  "cameras",
  "camera",
  "labels",
  "label",
  "zones",
  "zone",
  "sub_label",
  "subLabels",
  "sub_labels",
  "groups",
  "group",
  "face",
  "after",
  "before",
  "min_score",
  "max_score",
  "has_clip",
  "has_snapshot",
  "sort",
  "page",
  "size",
  "view",
  "columns",
  "event",
  "event_id",
  "id",
]);

// eventsHash builds the address bar hash from the filters, the open event and
// any parameters the page does not own, which are kept as they are.
export function eventsHash(currentHash: string, filters: EventFilters, eventId?: string): string {
  const parts: string[] = [];
  const canonical = filtersToQuery(filters);
  if (canonical) parts.push(canonical);
  const current = new URLSearchParams(hashQuery(currentHash));
  const extras = new URLSearchParams();
  for (const [k, v] of current) {
    if (!OWNED_KEYS.has(k) && v !== "") extras.append(k, v);
  }
  if ([...extras].length > 0) parts.push(extras.toString());
  if (eventId) parts.push("event=" + encodeURIComponent(eventId));
  return "#/events" + (parts.length ? "?" + parts.join("&") : "");
}

function addList(parts: string[], key: string, values: string[]) {
  if (values.length > 0) parts.push(key + "=" + values.map(encodeURIComponent).join(","));
}

// filtersToQuery is the address bar query, leaving out defaults.
export function filtersToQuery(filters: EventFilters): string {
  const parts: string[] = [];
  addList(parts, "cameras", filters.cameras);
  addList(parts, "labels", filters.labels);
  addList(parts, "zones", filters.zones);
  addList(parts, "group", filters.groups);
  addList(parts, "sub_label", filters.subLabels);
  if (filters.face) parts.push("face=" + encodeURIComponent(filters.face));
  if (filters.after !== undefined) parts.push("after=" + filters.after);
  if (filters.before !== undefined) parts.push("before=" + filters.before);
  if (filters.minScore !== undefined) parts.push("min_score=" + filters.minScore);
  if (filters.maxScore !== undefined) parts.push("max_score=" + filters.maxScore);
  const clip = boolValue(filters.hasClip);
  if (clip !== undefined) parts.push("has_clip=" + clip);
  const snap = boolValue(filters.hasSnapshot);
  if (snap !== undefined) parts.push("has_snapshot=" + snap);
  if (filters.sort.field !== DEFAULT_SORT.field || filters.sort.order !== DEFAULT_SORT.order) {
    parts.push("sort=" + sortValue(filters.sort));
  }
  if (filters.page > 1) parts.push("page=" + filters.page);
  if (filters.size !== DEFAULT_PAGE_SIZE) parts.push("size=" + filters.size);
  if (filters.view !== DEFAULT_VIEW) parts.push("view=" + filters.view);
  if (filters.columns !== DEFAULT_COLUMNS) parts.push("columns=" + filters.columns);
  return parts.join("&");
}

// buildEventsQuery is the /api/events request for the server-side filters,
// sort and page. With nothing set and the default page size it is
// "/api/events?limit=20".
export function buildEventsQuery(
  filters: EventFilters,
  options: { limit?: number; offset?: number } = {},
): string {
  const parts: string[] = [];
  addList(parts, "cameras", filters.cameras);
  addList(parts, "labels", filters.labels);
  addList(parts, "zones", filters.zones);
  addList(parts, "groups", filters.groups);
  addList(parts, "sub_labels", filters.subLabels);
  if (filters.face) parts.push("face=" + encodeURIComponent(filters.face));
  if (filters.after !== undefined) parts.push("after=" + filters.after);
  if (filters.before !== undefined) parts.push("before=" + filters.before);
  if (filters.minScore !== undefined) parts.push("min_score=" + filters.minScore);
  if (filters.maxScore !== undefined) parts.push("max_score=" + filters.maxScore);
  const clip = boolValue(filters.hasClip);
  if (clip !== undefined) parts.push("has_clip=" + clip);
  const snap = boolValue(filters.hasSnapshot);
  if (snap !== undefined) parts.push("has_snapshot=" + snap);
  if (filters.sort.field !== DEFAULT_SORT.field || filters.sort.order !== DEFAULT_SORT.order) {
    parts.push("sort=" + sortValue(filters.sort));
  }
  const limit = options.limit ?? filters.size;
  const offset = options.offset ?? Math.max(0, (filters.page - 1) * filters.size);
  if (offset > 0) parts.push("offset=" + offset);
  parts.push("limit=" + limit);
  return "/api/events?" + parts.join("&");
}

export function hasActiveFilters(filters: EventFilters): boolean {
  return (
    filters.cameras.length > 0 ||
    filters.labels.length > 0 ||
    filters.zones.length > 0 ||
    filters.subLabels.length > 0 ||
    filters.groups.length > 0 ||
    filters.face !== undefined ||
    filters.after !== undefined ||
    filters.before !== undefined ||
    filters.minScore !== undefined ||
    filters.maxScore !== undefined ||
    filters.hasClip !== undefined ||
    filters.hasSnapshot !== undefined
  );
}

// clearFilters drops every filter and goes back to the first page, keeping the
// sort order, page size and view the user picked.
export function clearFilters(filters: EventFilters): EventFilters {
  return { ...emptyFilters(), sort: filters.sort, size: filters.size, view: filters.view, columns: filters.columns };
}

export function patchFilters(filters: EventFilters, patch: Partial<EventFilters>): EventFilters {
  return { ...filters, ...patch, page: 1 };
}

// rangeToBounds turns a range picker's two ends into API bounds, swapping an
// inverted range instead of sending an empty one.
export function rangeToBounds(from?: number | null, to?: number | null): { after?: number; before?: number } {
  const a = from === null || from === undefined ? undefined : from;
  const b = to === null || to === undefined ? undefined : to;
  if (a === undefined) return b === undefined ? {} : { before: b };
  if (b === undefined) return { after: a };
  return a <= b ? { after: a, before: b } : { after: b, before: a };
}

export type FilterChip =
  | { key: string; kind: "camera" | "label" | "zone" | "subLabel" | "group" | "face"; value: string; label: string }
  | { key: string; kind: "after" | "before"; value: number; label: string }
  | { key: string; kind: "minScore" | "maxScore"; value: number; label: string }
  | { key: string; kind: "hasClip" | "hasSnapshot"; value: boolean; label: string };

// filterChips names every active filter. faceName is the display name of the
// chosen library person ("Unknown" when it cannot be looked up).
export function filterChips(filters: EventFilters, ui: UiConfig = {}, faceName?: string): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const v of filters.cameras) chips.push({ key: `camera:${v}`, kind: "camera", value: v, label: `Camera: ${v}` });
  for (const v of filters.groups) chips.push({ key: `group:${v}`, kind: "group", value: v, label: `Group: ${v}` });
  for (const v of filters.labels) chips.push({ key: `label:${v}`, kind: "label", value: v, label: `Label: ${v}` });
  for (const v of filters.zones) chips.push({ key: `zone:${v}`, kind: "zone", value: v, label: `Zone: ${v}` });
  for (const v of filters.subLabels) chips.push({ key: `subLabel:${v}`, kind: "subLabel", value: v, label: `Sub-label: ${v}` });
  if (filters.face) {
    chips.push({
      key: `face:${filters.face}`,
      kind: "face",
      value: filters.face,
      label: `Face: ${faceName?.trim() || "Unknown"}`,
    });
  }
  if (filters.after !== undefined) {
    chips.push({ key: "after", kind: "after", value: filters.after, label: `From ${dateTimeOf(filters.after, ui)}` });
  }
  if (filters.before !== undefined) {
    chips.push({ key: "before", kind: "before", value: filters.before, label: `Until ${dateTimeOf(filters.before, ui)}` });
  }
  if (filters.minScore !== undefined) {
    chips.push({
      key: "minScore",
      kind: "minScore",
      value: filters.minScore,
      label: `Score ≥ ${Math.round(filters.minScore * 100)}%`,
    });
  }
  if (filters.maxScore !== undefined) {
    chips.push({
      key: "maxScore",
      kind: "maxScore",
      value: filters.maxScore,
      label: `Score ≤ ${Math.round(filters.maxScore * 100)}%`,
    });
  }
  if (filters.hasClip !== undefined) {
    chips.push({
      key: "hasClip",
      kind: "hasClip",
      value: filters.hasClip,
      label: `Has clip: ${filters.hasClip ? "Yes" : "No"}`,
    });
  }
  if (filters.hasSnapshot !== undefined) {
    chips.push({
      key: "hasSnapshot",
      kind: "hasSnapshot",
      value: filters.hasSnapshot,
      label: `Has snapshot: ${filters.hasSnapshot ? "Yes" : "No"}`,
    });
  }
  return chips;
}

// withoutChip removes one chip's filter and goes back to the first page.
export function withoutChip(filters: EventFilters, chip: FilterChip): EventFilters {
  const next: EventFilters = { ...filters, page: 1 };
  switch (chip.kind) {
    case "camera":
      next.cameras = filters.cameras.filter((v) => v !== chip.value);
      break;
    case "group":
      next.groups = filters.groups.filter((v) => v !== chip.value);
      break;
    case "label":
      next.labels = filters.labels.filter((v) => v !== chip.value);
      break;
    case "zone":
      next.zones = filters.zones.filter((v) => v !== chip.value);
      break;
    case "subLabel":
      next.subLabels = filters.subLabels.filter((v) => v !== chip.value);
      break;
    case "face":
      next.face = undefined;
      break;
    case "after":
      next.after = undefined;
      break;
    case "before":
      next.before = undefined;
      break;
    case "minScore":
      next.minScore = undefined;
      break;
    case "maxScore":
      next.maxScore = undefined;
      break;
    case "hasClip":
      next.hasClip = undefined;
      break;
    case "hasSnapshot":
      next.hasSnapshot = undefined;
      break;
  }
  return next;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// sortEvents returns a new array ordered by the chosen field. Ties go to the
// newest event so the order stays predictable.
export function sortEvents<T extends Pick<Event, "camera" | "label" | "sub_label" | "start_time" | "top_score">>(
  events: T[],
  sort: EventSort,
): T[] {
  const dir = sort.order === "asc" ? 1 : -1;
  const primary = (a: T, b: T): number => {
    switch (sort.field) {
      case "time":
        return a.start_time - b.start_time;
      case "score":
        return a.top_score - b.top_score;
      case "camera":
        return collator.compare(a.camera, b.camera);
      case "label":
        return collator.compare(a.label, b.label) || collator.compare(a.sub_label ?? "", b.sub_label ?? "");
    }
  };
  return [...events].sort((a, b) => {
    const p = primary(a, b);
    if (p !== 0) return p * dir;
    return b.start_time - a.start_time;
  });
}

// visibleEvents is the client-side fallback for the filters the server now
// applies too: a server page comes back already filtered and sorted, so this
// keeps a stale or mocked answer honest without dropping anything the API
// already narrowed.
export function visibleEvents<
  T extends Pick<
    Event,
    "camera" | "label" | "sub_label" | "start_time" | "top_score" | "has_clip" | "has_snapshot"
  >,
>(
  events: T[],
  filters: Partial<Pick<EventFilters, "minScore" | "maxScore" | "subLabels" | "hasClip" | "hasSnapshot" | "sort">>,
): T[] {
  const kept = events.filter((e) => {
    if (filters.minScore !== undefined && e.top_score < filters.minScore) return false;
    if (filters.maxScore !== undefined && e.top_score > filters.maxScore) return false;
    if (filters.subLabels && filters.subLabels.length > 0 && (!e.sub_label || !filters.subLabels.includes(e.sub_label))) {
      return false;
    }
    if (filters.hasClip !== undefined && e.has_clip !== filters.hasClip) return false;
    if (filters.hasSnapshot !== undefined && e.has_snapshot !== filters.hasSnapshot) return false;
    return true;
  });
  return filters.sort ? sortEvents(kept, filters.sort) : kept;
}
