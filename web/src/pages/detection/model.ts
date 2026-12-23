// Pure helpers for the Detection page: the draft model, its PUT payload,
// label/camera key lists and the folds behind the live activity panels.
import { prettyCameraName } from "../../lib/live";
import type {
  ActivityData,
  CameraGroups,
  DetectionEvent,
  DetectionOverview,
  DetectionSettings,
  Draft,
  EventSummaryGroup,
  ExtrasData,
  ExtrasPayload,
  LabelCount,
  Sensitivity,
  SensitivityDraft,
  SensitivityPayload,
} from "./types";

export const BUILTIN_TYPE = "motion";

export type SensitivityField = keyof SensitivityDraft;
export type SensitivityPresetKey = "high" | "balanced" | "low" | "custom";

export type SensitivityPreset = {
  key: "high" | "balanced" | "low";
  label: string;
  hint: string;
  values: SensitivityDraft;
};

// People sensitivity defaults: faces smaller than 24 px are ignored, a face
// needs a 70% match to count as a known person and sightings stay counted for
// 30 seconds.
export const PEOPLE_SENSITIVITY_DEFAULTS = {
  face_min_size: 24,
  people_match_pct: 70,
  face_merge_pct: 75,
  people_window_seconds: 30,
} as const;

// The displayed values match the API's effective defaults (threshold 30,
// contour area 10, minimum share 0.001 = 0.1% of the picture, min area 0).
export const SENSITIVITY_DEFAULTS: SensitivityDraft = {
  motion_threshold: 30,
  motion_contour_area: 10,
  detection_min_size_pct: 0.1,
  detection_min_area: 0,
  ...PEOPLE_SENSITIVITY_DEFAULTS,
};

export const SENSITIVITY_PRESETS: readonly SensitivityPreset[] = [
  {
    key: "high",
    label: "High sensitivity",
    hint: "Catches small or distant movement; more events.",
    values: {
      motion_threshold: 20,
      motion_contour_area: 5,
      detection_min_size_pct: 0.05,
      detection_min_area: 0,
      ...PEOPLE_SENSITIVITY_DEFAULTS,
    },
  },
  {
    key: "balanced",
    label: "Balanced",
    hint: "Default thresholds that suit most cameras.",
    values: { ...SENSITIVITY_DEFAULTS },
  },
  {
    key: "low",
    label: "Low sensitivity",
    hint: "Fewer false detections from noise, rain or night flicker.",
    values: {
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_size_pct: 0.5,
      detection_min_area: 0,
      ...PEOPLE_SENSITIVITY_DEFAULTS,
    },
  },
];

export const SENSITIVITY_LIMITS: Record<
  SensitivityField,
  { min: number; max: number; step: number; precision?: number; suffix?: string }
> = {
  motion_threshold: { min: 1, max: 255, step: 1 },
  motion_contour_area: { min: 1, max: 1000, step: 1 },
  detection_min_size_pct: { min: 0.01, max: 20, step: 0.05, precision: 2, suffix: "%" },
  detection_min_area: { min: 0, max: 100000, step: 10, suffix: "px" },
  face_min_size: { min: 8, max: 200, step: 1, suffix: "px" },
  people_match_pct: { min: 50, max: 95, step: 1, suffix: "%" },
  face_merge_pct: { min: 50, max: 100, step: 1, suffix: "%" },
  people_window_seconds: { min: 5, max: 300, step: 1, suffix: "s" },
};

// clampSensitivityValue keeps typed or dragged values inside the range the
// backend accepts for the page and rounds to the field's precision.
export function clampSensitivityValue(field: SensitivityField, value: number): number {
  const lim = SENSITIVITY_LIMITS[field];
  if (typeof value !== "number" || !Number.isFinite(value)) return SENSITIVITY_DEFAULTS[field];
  const clamped = Math.min(lim.max, Math.max(lim.min, value));
  if (field === "detection_min_size_pct") return Math.round(clamped * 100) / 100;
  return Math.round(clamped);
}

// sensitivityDraftFrom maps the API's share (0..1) to a percent for display.
// Zero or missing values become the effective defaults.
export function sensitivityDraftFrom(s?: Sensitivity | null): SensitivityDraft {
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const threshold = num(s?.motion_threshold);
  const area = num(s?.motion_contour_area);
  const share = num(s?.detection_min_share);
  const minArea = num(s?.detection_min_area);
  const faceSize = num(s?.face_min_size);
  const similarity = num(s?.people_min_similarity);
  const merge = num(s?.face_merge_similarity);
  const window = num(s?.people_window_seconds);
  return {
    motion_threshold: clampSensitivityValue(
      "motion_threshold",
      threshold && threshold > 0 ? threshold : SENSITIVITY_DEFAULTS.motion_threshold,
    ),
    motion_contour_area: clampSensitivityValue(
      "motion_contour_area",
      area && area > 0 ? area : SENSITIVITY_DEFAULTS.motion_contour_area,
    ),
    detection_min_size_pct: clampSensitivityValue(
      "detection_min_size_pct",
      share && share > 0 ? share * 100 : SENSITIVITY_DEFAULTS.detection_min_size_pct,
    ),
    detection_min_area: clampSensitivityValue("detection_min_area", minArea && minArea > 0 ? minArea : 0),
    face_min_size: clampSensitivityValue(
      "face_min_size",
      faceSize && faceSize > 0 ? faceSize : SENSITIVITY_DEFAULTS.face_min_size,
    ),
    people_match_pct: clampSensitivityValue(
      "people_match_pct",
      similarity !== undefined ? similarity * 100 : SENSITIVITY_DEFAULTS.people_match_pct,
    ),
    face_merge_pct: clampSensitivityValue(
      "face_merge_pct",
      merge && merge > 0 ? merge * 100 : SENSITIVITY_DEFAULTS.face_merge_pct,
    ),
    people_window_seconds: clampSensitivityValue(
      "people_window_seconds",
      window && window > 0 ? window : SENSITIVITY_DEFAULTS.people_window_seconds,
    ),
  };
}

// sensitivityPayloadFrom converts the displayed percent back to a 0..1 share
// with at most four decimal places (the percent has two).
export function sensitivityPayloadFrom(s: SensitivityDraft): SensitivityPayload {
  const pct = clampSensitivityValue("detection_min_size_pct", s.detection_min_size_pct);
  const matchPct = clampSensitivityValue("people_match_pct", s.people_match_pct);
  return {
    motion_threshold: clampSensitivityValue("motion_threshold", s.motion_threshold),
    motion_contour_area: clampSensitivityValue("motion_contour_area", s.motion_contour_area),
    detection_min_share: Math.round(pct * 100) / 10000,
    detection_min_area: clampSensitivityValue("detection_min_area", s.detection_min_area),
    face_min_size: clampSensitivityValue("face_min_size", s.face_min_size),
    people_min_similarity: Math.round(matchPct * 100) / 10000,
    face_merge_similarity: clampSensitivityValue("face_merge_pct", s.face_merge_pct) / 100,
    people_window_seconds: clampSensitivityValue("people_window_seconds", s.people_window_seconds),
  };
}

export function sameSensitivity(a: SensitivityDraft, b: SensitivityDraft): boolean {
  return (
    a.motion_threshold === b.motion_threshold &&
    a.motion_contour_area === b.motion_contour_area &&
    a.detection_min_size_pct === b.detection_min_size_pct &&
    a.detection_min_area === b.detection_min_area &&
    a.face_min_size === b.face_min_size &&
    a.people_match_pct === b.people_match_pct &&
    a.face_merge_pct === b.face_merge_pct &&
    a.people_window_seconds === b.people_window_seconds
  );
}

// sameCoreSensitivity compares the motion/detection fields the presets set;
// the people-counting fields are independent of the sensitivity presets.
function sameCoreSensitivity(a: SensitivityDraft, b: SensitivityDraft): boolean {
  return (
    a.motion_threshold === b.motion_threshold &&
    a.motion_contour_area === b.motion_contour_area &&
    a.detection_min_size_pct === b.detection_min_size_pct &&
    a.detection_min_area === b.detection_min_area
  );
}

// sameMotionSensitivity compares only the fields whose change reconnects
// cameras (the motion detector's threshold and contour area).
export function sameMotionSensitivity(a: SensitivityDraft, b: SensitivityDraft): boolean {
  return a.motion_threshold === b.motion_threshold && a.motion_contour_area === b.motion_contour_area;
}

export function sensitivityPresetOf(s: SensitivityDraft): SensitivityPreset | undefined {
  return SENSITIVITY_PRESETS.find((preset) => sameCoreSensitivity(s, preset.values));
}

export function sensitivityPresetKey(s: SensitivityDraft): SensitivityPresetKey {
  return sensitivityPresetOf(s)?.key ?? "custom";
}

export function sensitivityPresetLabel(s: SensitivityDraft): string {
  return sensitivityPresetOf(s)?.label ?? "Custom";
}

export function sensitivityPresetValues(key: SensitivityPreset["key"]): SensitivityDraft {
  const preset = SENSITIVITY_PRESETS.find((p) => p.key === key) ?? SENSITIVITY_PRESETS[1];
  return { ...preset.values };
}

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

// cleanGroups copies saved camera groups, dropping blank names, duplicate
// cameras and empty groups so the draft only holds usable groups.
export function cleanGroups(raw: unknown): CameraGroups {
  const out: CameraGroups = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [rawName, rawCams] of Object.entries(raw as Record<string, unknown>)) {
    const name = rawName.trim();
    if (!name || out[name]) continue;
    const cameras: string[] = [];
    if (Array.isArray(rawCams)) {
      for (const rawCam of rawCams) {
        if (typeof rawCam !== "string") continue;
        const cam = rawCam.trim();
        if (cam && !cameras.includes(cam)) cameras.push(cam);
      }
    }
    if (cameras.length === 0) continue;
    out[name] = cameras;
  }
  return out;
}

export function copyGroups(groups: CameraGroups): CameraGroups {
  const out: CameraGroups = {};
  for (const [name, cameras] of Object.entries(groups)) out[name] = [...cameras];
  return out;
}

// sameGroups compares group names and each group's cameras regardless of the
// order cameras were picked in.
export function sameGroups(a: CameraGroups, b: CameraGroups): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((name) => {
    if (!(name in b)) return false;
    const ac = [...a[name]].sort();
    const bc = [...b[name]].sort();
    return ac.length === bc.length && ac.every((cam, i) => cam === bc[i]);
  });
}

// validateGroupName checks a new or renamed group name: non-empty and unique
// among the other groups (case-insensitive). currentName is excluded when
// renaming a group to itself or changing its case.
export function validateGroupName(name: string, groups: CameraGroups, currentName?: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a group name.";
  const lower = trimmed.toLowerCase();
  for (const existing of Object.keys(groups)) {
    if (currentName !== undefined && existing === currentName) continue;
    if (existing.toLowerCase() === lower) return "A group with this name already exists.";
  }
  return undefined;
}

export function validateGroupCameras(cameras: string[]): string | undefined {
  return cameras.length === 0 ? "Choose at least one camera." : undefined;
}

export function addGroup(groups: CameraGroups, name: string, cameras: string[]): CameraGroups {
  const next = copyGroups(groups);
  next[name.trim()] = [...cameras];
  return next;
}

export function removeGroup(groups: CameraGroups, name: string): CameraGroups {
  const next = copyGroups(groups);
  delete next[name];
  return next;
}

export function renameGroup(groups: CameraGroups, oldName: string, newName: string): CameraGroups {
  const trimmed = newName.trim();
  if (oldName === trimmed) return groups;
  const next: CameraGroups = {};
  for (const [name, cameras] of Object.entries(groups)) {
    if (name === oldName) next[trimmed] = [...cameras];
    else next[name] = [...cameras];
  }
  return next;
}

// personDisplayName is the label a counted person or face cluster shows:
// its name when known, otherwise "Unknown".
export function personDisplayName(person: { name?: string | null }): string {
  return cleanLabel(person?.name) || "Unknown";
}

// personThumbnail resolves the face thumbnail URL for a person or cluster.
export function personThumbnail(person: { id: string; thumbnail_url?: string }): string {
  const url = typeof person?.thumbnail_url === "string" ? person.thumbnail_url.trim() : "";
  return url || `/api/aerie/faces/${encodeURIComponent(person.id)}/thumbnail.jpg`;
}

export function peopleCountLabel(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  return `${n} ${n === 1 ? "person" : "people"}`;
}

// draftFrom maps saved settings (missing = on, except people = off) onto
// every displayed key.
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
    people: e.people === true,
    pause_on_battery: e.pause_on_battery === true,
    types,
    cameras,
    groups: cleanGroups(e.groups),
    sensitivity: sensitivityDraftFrom(e.sensitivity),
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
    a.people === b.people &&
    a.pause_on_battery === b.pause_on_battery &&
    sameMap(a.types, b.types) &&
    sameMap(a.cameras, b.cameras) &&
    sameGroups(a.groups, b.groups) &&
    sameSensitivity(a.sensitivity, b.sensitivity)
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
    people: draft.people,
    pause_on_battery: draft.pause_on_battery,
    types,
    cameras,
    groups: copyGroups(draft.groups),
    sensitivity: sensitivityPayloadFrom(draft.sensitivity),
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
