// The shapes of GET /api/aerie/overview, as the Mesh page reads them.

export type MeshLink = {
  rtt: number;
  loss: number;
  hops: number;
  seq?: number;
  held?: number;
};

export type Battery = {
  level: number;
  charging: boolean;
};

export type Buffer = {
  segments?: number;
  bytes?: number;
  pending?: number;
  pending_segments?: number;
};

export type UploadQueue = {
  camera: string;
  staged_files?: number;
  staged_segments?: number;
  staged_bytes?: number;
  ready_files?: number;
  ready_segments?: number;
  ready_bytes?: number;
  inflight_files?: number;
  inflight_bytes?: number;
  uploaded?: number;
  uploaded_bytes?: number;
  failures?: number;
  last_upload?: string;
  last_error?: string;
};

export type UploadActive = {
  id?: number;
  camera: string;
  key: string;
  start?: string;
  end?: string;
  size: number;
  sent: number;
  attempts: number;
  started: string;
};

export type UploadEvent = {
  time: string;
  camera: string;
  key: string;
  start?: string;
  end?: string;
  size: number;
  sent?: number;
  attempt?: number;
  ok: boolean;
  duration: number;
  error?: string;
};

export type UploadActivity = {
  cameras?: UploadQueue[] | null;
  in_progress?: UploadActive[] | null;
  log?: UploadEvent[] | null;
};

export type Load = {
  cores?: number;
  cpu?: number;
  own?: number;
  net_in?: number;
  net_out?: number;
  disk_read?: number;
  disk_write?: number;
  temp?: number; // degrees Celsius; absent or negative if unknown
  mem_used?: number;
  pressure?: boolean;
  upload?: number;
  received?: number;
  sent?: number;
  disk_total?: number;
  disk_free?: number;
  clients?: number;
  viewers?: number;
  cameras?: Record<string, number> | null;
  motion?: string[] | null;
  buffers?: Record<string, Buffer> | null;
  upload_queues?: UploadQueue[] | null;
  upload_active?: UploadActive[] | null;
  upload_log?: UploadEvent[] | null;
};

export type OverviewNode = {
  id: string;
  self: boolean;
  addr?: string;
  ui?: string;
  up: number;
  seen: number;
  weight?: number;
  max_cameras?: number;
  ffmpeg: boolean;
  draining: boolean;
  leader: boolean;
  labels?: string[] | null;
  platform?: string;
  battery?: Battery | null;
  mem_budget: number;
  pool_version?: number;
  load?: Load | null;
  links?: Record<string, MeshLink> | null;
};

// A node the overview stopped listing, kept for a short while with the time
// it went missing.
export type LostNode = OverviewNode & { lost: number };

export type OverviewCamera = {
  name: string;
  owner?: string;
  active?: string;
  rate: number;
  motion: boolean;
  fps?: number;
  error?: string;
  upload?: boolean;
  on: boolean;
  memory_bytes?: number;
  pending_bytes?: number;
  pending_segments?: number;
  queue?: UploadQueue | null;
};

export type OverviewStorage = {
  type: string;
  name: string;
  detail?: string;
  total: number;
  used: number;
  recordings: number;
  bytes: number;
  queued?: number;
  failures?: number;
  last_upload?: string;
  error?: string;
};

export type Overview = {
  node: string;
  mesh: boolean;
  settling?: boolean;
  failure_timeout?: number;
  nodes: OverviewNode[];
  cameras: OverviewCamera[];
  storage: OverviewStorage;
  uploads?: UploadActivity | null;
  pool_version?: number;
  discovery?: { auto?: boolean; last?: string; found?: number; added?: number };
};
