// What the Events page filters, sorts and keeps in the address bar. Everything
// here is pure so the query strings, chips and ordering can be tested without
// rendering the page.

import type { Event } from "../../types";
import { clock } from "../../lib/format";

export type SortField = "time" | "score" | "camera" | "label";
export type SortOrder = "asc" | "desc";
export type EventSort = { field: SortField; order: SortOrder };

export type EventFilters = {
  cameras: string[];
  labels: string[];
  zones: string[];
  subLabels: string[];
  after?: number; // unix seconds
  before?: number; // unix seconds
  minScore?: number; // 0..1, applied to top_score
  sort: EventSort;
  page: number; // 1 based
  size: number;
};

export const EVENT_LIMIT = 100;
export const DEFAULT_PAGE_SIZE = 20;
export const PAGE_SIZES = [10, 20, 50, 100];
export const MIN_SCORES = [0.5, 0.7, 0.8, 0.9];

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
    sort: { ...DEFAULT_SORT },
    page: 1,
    size: DEFAULT_PAGE_SIZE,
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

function parseSort(raw: string | null | undefined): EventSort {
  if (!raw) return { ...DEFAULT_SORT };
  const [fieldRaw, orderRaw] = raw.split(":");
  const field = SORT_FIELDS.includes(fieldRaw as SortField) ? (fieldRaw as SortField) : DEFAULT_SORT.field;
  const fallback: SortOrder = field === "camera" || field === "label" ? "asc" : "desc";
  const order: SortOrder = orderRaw === "asc" || orderRaw === "desc" ? orderRaw : fallback;
  return { field, order };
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

// filtersFromQuery reads the address bar parameters. Single-value synonyms
// ("camera", "label", "zone") are accepted too, matching the API.
export function filtersFromQuery(input: string | URLSearchParams): EventFilters {
  const p = typeof input === "string" ? new URLSearchParams(input.replace(/^\?/, "")) : input;
  const f = emptyFilters();
  f.cameras = parseList(p.get("cameras") ?? p.get("camera"));
  f.labels = parseList(p.get("labels") ?? p.get("label"));
  f.zones = parseList(p.get("zones") ?? p.get("zone"));
  f.subLabels = parseList(p.get("sub_label") ?? p.get("subLabels"));
  f.after = parseTime(p.get("after"));
  f.before = parseTime(p.get("before"));
  const score = Number(p.get("min_score"));
  if (Number.isFinite(score) && score > 0) f.minScore = Math.min(score, 1);
  f.sort = parseSort(p.get("sort"));
  const page = Number(p.get("page"));
  if (Number.isInteger(page) && page > 0) f.page = page;
  const size = Number(p.get("size"));
  if (PAGE_SIZES.includes(size)) f.size = size;
  return f;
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
  addList(parts, "sub_label", filters.subLabels);
  if (filters.after !== undefined) parts.push("after=" + filters.after);
  if (filters.before !== undefined) parts.push("before=" + filters.before);
  if (filters.minScore !== undefined) parts.push("min_score=" + filters.minScore);
  if (filters.sort.field !== DEFAULT_SORT.field || filters.sort.order !== DEFAULT_SORT.order) {
    parts.push("sort=" + sortValue(filters.sort));
  }
  if (filters.page > 1) parts.push("page=" + filters.page);
  if (filters.size !== DEFAULT_PAGE_SIZE) parts.push("size=" + filters.size);
  return parts.join("&");
}

// buildEventsQuery is the /api/events request for the server-side filters. With
// no filters and the default limit it is exactly "/api/events?limit=100".
export function buildEventsQuery(filters: EventFilters, limit = EVENT_LIMIT): string {
  const parts: string[] = [];
  addList(parts, "cameras", filters.cameras);
  addList(parts, "labels", filters.labels);
  addList(parts, "zones", filters.zones);
  if (filters.after !== undefined) parts.push("after=" + filters.after);
  if (filters.before !== undefined) parts.push("before=" + filters.before);
  parts.push("limit=" + limit);
  return "/api/events?" + parts.join("&");
}

export function hasActiveFilters(filters: EventFilters): boolean {
  return (
    filters.cameras.length > 0 ||
    filters.labels.length > 0 ||
    filters.zones.length > 0 ||
    filters.subLabels.length > 0 ||
    filters.after !== undefined ||
    filters.before !== undefined ||
    filters.minScore !== undefined
  );
}

// clearFilters drops every filter and goes back to the first page, keeping the
// sort order and page size the user picked.
export function clearFilters(filters: EventFilters): EventFilters {
  return { ...emptyFilters(), sort: filters.sort, size: filters.size };
}

export function patchFilters(filters: EventFilters, patch: Partial<EventFilters>): EventFilters {
  return { ...filters, ...patch, page: 1 };
}

export type FilterChip =
  | { key: string; kind: "camera" | "label" | "zone" | "subLabel"; value: string; label: string }
  | { key: string; kind: "after" | "before"; value: number; label: string }
  | { key: string; kind: "minScore"; value: number; label: string };

export function filterChips(filters: EventFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const v of filters.cameras) chips.push({ key: `camera:${v}`, kind: "camera", value: v, label: `Camera: ${v}` });
  for (const v of filters.labels) chips.push({ key: `label:${v}`, kind: "label", value: v, label: `Label: ${v}` });
  for (const v of filters.zones) chips.push({ key: `zone:${v}`, kind: "zone", value: v, label: `Zone: ${v}` });
  for (const v of filters.subLabels) chips.push({ key: `subLabel:${v}`, kind: "subLabel", value: v, label: `Sub-label: ${v}` });
  if (filters.after !== undefined) chips.push({ key: "after", kind: "after", value: filters.after, label: `From ${clock(filters.after)}` });
  if (filters.before !== undefined) chips.push({ key: "before", kind: "before", value: filters.before, label: `Until ${clock(filters.before)}` });
  if (filters.minScore !== undefined) {
    chips.push({ key: "minScore", kind: "minScore", value: filters.minScore, label: `Score ≥ ${Math.round(filters.minScore * 100)}%` });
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
    case "label":
      next.labels = filters.labels.filter((v) => v !== chip.value);
      break;
    case "zone":
      next.zones = filters.zones.filter((v) => v !== chip.value);
      break;
    case "subLabel":
      next.subLabels = filters.subLabels.filter((v) => v !== chip.value);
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

// visibleEvents applies the filters the API does not know about (score and
// sub-label) and then sorts what is left.
export function visibleEvents<T extends Pick<Event, "camera" | "label" | "sub_label" | "start_time" | "top_score">>(
  events: T[],
  filters: Pick<EventFilters, "minScore" | "subLabels" | "sort">,
): T[] {
  const kept = events.filter((e) => {
    if (filters.minScore !== undefined && e.top_score < filters.minScore) return false;
    if (filters.subLabels.length > 0 && (!e.sub_label || !filters.subLabels.includes(e.sub_label))) return false;
    return true;
  });
  return sortEvents(kept, filters.sort);
}
