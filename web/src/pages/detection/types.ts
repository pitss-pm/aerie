// Shapes the Detection page reads from the node API.
import type { Event as ApiEvent } from "../../types";

export type Sensitivity = {
  motion_threshold?: number;
  motion_contour_area?: number;
  detection_min_share?: number;
  detection_min_area?: number;
  face_min_size?: number;
  people_min_similarity?: number;
  face_merge_similarity?: number;
  people_window_seconds?: number;
};

export type ExtrasData = {
  pause_on_battery?: boolean;
  enabled?: boolean;
  motion?: boolean;
  detection?: boolean;
  events?: boolean;
  people?: boolean;
  types?: Record<string, boolean> | null;
  cameras?: Record<string, boolean> | null;
  groups?: Record<string, string[]> | null;
  sensitivity?: Sensitivity | null;
};

export type DetectionSettings = {
  extras?: ExtrasData | null;
  // Detection is paused right now because this device runs on battery.
  detection_paused?: boolean;
  cameras?: { name?: string }[] | null;
  persistent?: boolean;
};

export type DetectionEvent = ApiEvent;

export type EventSummaryGroup = {
  camera: string;
  label: string;
  sub_label?: string | null;
  day: string;
  zones?: string[];
  count: number;
};

export type OverviewCameraActivity = { name: string; motion?: boolean; on?: boolean };

export type DetectionOverview = { cameras?: OverviewCameraActivity[] | null };

export type LabelCount = { label: string; count: number };

// ActivityData is what the live activity panels show, folded from the events
// endpoints and the optional overview answer.
export type ActivityData = {
  events: DetectionEvent[];
  total: number;
  summary: EventSummaryGroup[];
  summaryOk: boolean;
  overview: DetectionOverview | null;
  today: number | null;
  todayKey: string;
  byLabel: LabelCount[];
  labelSource: "summary" | "recent";
  cameraCounts: Record<string, number>;
  cameraCountSource: "summary" | "recent";
  camerasWithMotion: string[];
  fetchedAt: number;
};

// SensitivityDraft holds what the controls display: sizes are a percent of
// the picture so people do not have to type fractions like 0.001. People
// sensitivity is shown as whole pixels, a percent match threshold and seconds.
export type SensitivityDraft = {
  motion_threshold: number;
  motion_contour_area: number;
  detection_min_size_pct: number;
  detection_min_area: number;
  face_min_size: number;
  people_match_pct: number;
  face_merge_pct: number;
  people_window_seconds: number;
};

// SensitivityPayload is the API shape: detection_min_share and
// people_min_similarity are 0..1 shares.
export type SensitivityPayload = {
  motion_threshold: number;
  motion_contour_area: number;
  detection_min_share: number;
  detection_min_area: number;
  face_min_size: number;
  people_min_similarity: number;
  face_merge_similarity: number;
  people_window_seconds: number;
};

// CameraGroups maps a group name to the camera names in it.
export type CameraGroups = Record<string, string[]>;

// Draft is the editable state of the Detection controls.
export type Draft = {
  pause_on_battery: boolean;
  enabled: boolean;
  motion: boolean;
  detection: boolean;
  events: boolean;
  people: boolean;
  types: Record<string, boolean>;
  cameras: Record<string, boolean>;
  groups: CameraGroups;
  sensitivity: SensitivityDraft;
};

// ExtrasPayload is the PUT /api/aerie/settings/extras body.
export type ExtrasPayload = {
  pause_on_battery: boolean;
  enabled: boolean;
  motion: boolean;
  detection: boolean;
  events: boolean;
  people: boolean;
  types: Record<string, boolean>;
  cameras: Record<string, boolean>;
  groups: CameraGroups;
  sensitivity: SensitivityPayload;
};

// A person counted by the node's people counter. Unknown clusters carry an
// empty name and known false.
export type PersonSeen = {
  id: string;
  name: string;
  known: boolean;
  last_seen: number;
  thumbnail_url: string;
};

// PeopleCamera is one camera's live people count.
export type PeopleCamera = {
  count: number;
  people: PersonSeen[];
};

// PeopleGroup is a camera group's combined live people count.
export type PeopleGroup = {
  cameras: string[];
  count: number;
  people: PersonSeen[];
};

// PeopleData is the GET /api/aerie/people answer.
export type PeopleData = {
  enabled: boolean;
  updated_at?: string | number;
  cameras: Record<string, PeopleCamera>;
  groups: Record<string, PeopleGroup>;
};

export type Feedback = { kind: "ok" | "error" | "info" | "warning"; text: string };
