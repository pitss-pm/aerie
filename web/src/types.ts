// What the API answers, as the pages use it.

export type Camera = {
  name: string;
  owner?: string;
  running_here: boolean;
  runtime?: { state: string; source: string; fps: number; restarts: number; last_error?: string };
  buffer?: { segments: number; memory_bytes: number; pending_bytes: number; pending_count: number };
};

export type Event = {
  id: string;
  camera: string;
  label: string;
  sub_label?: string | null;
  start_time: number;
  end_time?: number | null;
  score: number;
  top_score: number;
  stationary: boolean;
  box: [number, number, number, number];
  zones: string[];
  entered_zones: string[];
  has_clip: boolean;
  has_snapshot: boolean;
  faces?: { person_id: string; name: string; known: boolean; score: number }[];
};
