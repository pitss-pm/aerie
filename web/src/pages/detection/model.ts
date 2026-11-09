// Pure helpers for the Detection page: the draft model, its PUT payload,
// label/camera key lists and the folds behind the live activity panels.
import { prettyCameraName } from "../../lib/live";
import type {
  ActivityData,
  DetectionEvent,
  DetectionOverview,
  DetectionSettings,
  Draft,
  EventSummaryGroup,
  ExtrasData,
  ExtrasPayload,
  LabelCount,
} from "./types";

export const BUILTIN_TYPE = "motion";

const cleanLabel = (s: unknown): string => (typeof s === "string" ? s.trim() : "");

// typeKeysFrom is the ordered list of detection types: the built-in motion
// detector first, then labels from /api/labels, then any saved keys that are
// no longer listed so a stored choice is never silently dropped.
export function typeKeysFrom(labels: string[], extras?: ExtrasData | null): string[] {
  const keys = [BUILTIN_TYPE];
  const seen = new Set<string>([BUILTIN_TYPE]);
  for (const raw of labels) {
    const label = cleanLabel(raw);
    if (!label || seen.has(label) || label.toLowerCase() === BUILTIN_TYPE) continue;
    seen.add(label);
    keys.push(label);
  }
  const saved = Object.keys(extras?.types ?? {})
    .filter((k) => k && !seen.has(k))
    .sort();
  for (const key of saved) {
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

// cameraNamesFrom lists the cameras shown as cards: the pool's cameras in
// their API order, plus any camera keys already saved.
export function cameraNamesFrom(settings: DetectionSettings): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const cam of settings.cameras ?? []) {
    const name = cleanLabel(cam?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  const saved = Object.keys(settings.extras?.cameras ?? {})
    .filter((k) => k && !seen.has(k))
    .sort();
  for (const name of saved) {
    seen.add(name);
    names.push(name);
  }
  return names;
}

// draftFrom maps saved settings (missing = on) onto every displayed key.
export function draftFrom(extras: ExtrasData | null | undefined, typeKeys: string[], cameraNames: string[]): Draft {
  const e = extras ?? {};
  const types: Record<string, boolean> = {};
  for (const key of typeKeys) types[key] = e.types?.[key] !== false;
  const cameras: Record<string, boolean> = {};
  for (const name of cameraNames) cameras[name] = e.cameras?.[name] !== false;
  return {
    enabled: e.enabled !== false,
    motion: e.motion !== false,
    detection: e.detection !== false,
    events: e.events !== false,
    types,
    cameras,
  };
}

function sameMap(a: Record<string, boolean>, b: Record<string, boolean>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => k in b && a[k] === b[k]);
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.enabled === b.enabled &&
    a.motion === b.motion &&
    a.detection === b.detection &&
    a.events === b.events &&
    sameMap(a.types, b.types) &&
    sameMap(a.cameras, b.cameras)
  );
}

export function sameBoolMap(a: Record<string, boolean>, b: Record<string, boolean>): boolean {
  return sameMap(a, b);
}

// payloadFrom always writes every displayed key, so the saved maps name every
// switch the page shows and older payload shapes stay untouched.
export function payloadFrom(draft: Draft, typeKeys: string[], cameraNames: string[]): ExtrasPayload {
  const types: Record<string, boolean> = {};
  for (const key of typeKeys) types[key] = draft.types[key] !== false;
  const cameras: Record<string, boolean> = {};
  for (const name of cameraNames) cameras[name] = draft.cameras[name] !== false;
  return {
    enabled: draft.enabled,
    motion: draft.motion,
    detection: draft.detection,
    events: draft.events,
    types,
    cameras,
  };
}

export function countEnabled(map: Record<string, boolean>, keys: string[]): number {
  return keys.reduce((n, key) => n + (map[key] !== false ? 1 : 0), 0);
}

// prettyLabel turns a label key such as traffic_light into Traffic Light.
export function prettyLabel(label: string): string {
  const text = cleanLabel(label);
  if (!text) return "";
  return text
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

// typeTitle is the card and switch name of a detection type.
export function typeTitle(key: string): string {
  if (key === BUILTIN_TYPE) return "Motion detection";
  return `${prettyLabel(key)} detection`;
}

export function cameraTitle(name: string): string {
  return prettyCameraName(name) || name;
}

export function typeHelp(key: string): string {
  if (key === BUILTIN_TYPE) return "Built-in motion-box detector; detections are labelled motion.";
  return `Applies when a detection model produces the "${key}" label.`;
}

// localDayKey formats a timestamp as the local YYYY-MM-DD day the events
// summary groups by when given the browser timezone.
export function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function timeAgo(seconds: number, nowMs: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const diff = Math.max(0, nowMs - seconds * 1000);
  const s = diff / 1000;
  if (s < 10) return "just now";
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function scoreLabel(score: number): string {
  if (!Number.isFinite(score)) return "—";
  const clamped = Math.max(0, Math.min(1, score));
  // Tiny motion-box area scores are real but round to 0%; say so honestly.
  if (clamped > 0 && clamped < 0.005) return "<1%";
  return `${Math.round(clamped * 100)}%`;
}

function topLabels(counts: Map<string, number>): LabelCount[] {
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

// aggregateActivity folds the latest events page, the grouped summary and the
// optional overview into the figures the page shows. Nothing is invented: a
// failed summary leaves today's count unavailable and falls back to the
// recent events for label/camera counts.
export function aggregateActivity(input: {
  events: DetectionEvent[];
  total: number;
  summary: EventSummaryGroup[];
  summaryOk: boolean;
  overview: DetectionOverview | null;
  now: number;
}): ActivityData {
  const { events, total, summary, summaryOk, overview, now } = input;
  const todayKey = localDayKey(now);
  let today: number | null = null;
  const byLabel = new Map<string, number>();
  const cameraCounts: Record<string, number> = {};
  if (summaryOk) {
    today = 0;
    for (const group of summary) {
      const count = Number.isFinite(group.count) ? group.count : 0;
      if (group.day === todayKey) today += count;
      if (group.label) byLabel.set(group.label, (byLabel.get(group.label) ?? 0) + count);
      if (group.camera) cameraCounts[group.camera] = (cameraCounts[group.camera] ?? 0) + count;
    }
  } else {
    // Without the summary only the latest events page is known, so today's
    // exact count stays unavailable and label/camera counts use that page.
    for (const e of events) {
      if (!e || typeof e !== "object") continue;
      if (e.label) byLabel.set(e.label, (byLabel.get(e.label) ?? 0) + 1);
      if (e.camera) cameraCounts[e.camera] = (cameraCounts[e.camera] ?? 0) + 1;
    }
  }
  const camerasWithMotion: string[] = [];
  for (const cam of overview?.cameras ?? []) {
    if (cam && cam.name && cam.motion === true) camerasWithMotion.push(cam.name);
  }
  return {
    events,
    total,
    summary,
    summaryOk,
    overview,
    today,
    todayKey,
    byLabel: topLabels(byLabel),
    labelSource: summaryOk ? "summary" : "recent",
    cameraCounts,
    cameraCountSource: summaryOk ? "summary" : "recent",
    camerasWithMotion,
    fetchedAt: now,
  };
}

export function latestByCamera(events: DetectionEvent[]): Record<string, DetectionEvent> {
  const out: Record<string, DetectionEvent> = {};
  for (const e of events) {
    if (!e || !e.camera) continue;
    const prev = out[e.camera];
    if (!prev || (e.start_time ?? 0) > (prev.start_time ?? 0)) out[e.camera] = e;
  }
  return out;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function timezoneParam(tz: string): string {
  return tz.replaceAll("/", ",");
}
