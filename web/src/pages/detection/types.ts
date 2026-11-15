// Shapes the Detection page reads from the node API.
import type { Event as ApiEvent } from "../../types";

export type ExtrasData = {
  enabled?: boolean;
  motion?: boolean;
  detection?: boolean;
  events?: boolean;
  types?: Record<string, boolean> | null;
  cameras?: Record<string, boolean> | null;
};

export type DetectionSettings = {
  extras?: ExtrasData | null;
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

// Draft is the editable state of the Detection controls.
export type Draft = {
  enabled: boolean;
  motion: boolean;
  detection: boolean;
  events: boolean;
  types: Record<string, boolean>;
  cameras: Record<string, boolean>;
};

// ExtrasPayload is the PUT /api/aerie/settings/extras body.
export type ExtrasPayload = {
  enabled: boolean;
  motion: boolean;
  detection: boolean;
  events: boolean;
  types: Record<string, boolean>;
  cameras: Record<string, boolean>;
};

export type Feedback = { kind: "ok" | "error" | "info" | "warning"; text: string };
