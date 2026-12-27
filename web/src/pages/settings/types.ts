// Shapes of the settings API responses, as the Settings page reads them.

export type StorageForm = {
  type: string;
  prefix?: string;
  path?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  path_style?: boolean;
  access_key?: string;
  secret_key?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  folder_id?: string;
  drive_id?: string;
  tenant?: string;
  url?: string;
  username?: string;
  password?: string;
  container_url?: string;
  has?: string[];
};

export type Disk = { path: string; total: number; free: number; error?: string };

export type MemorySettings = { min: number; max: number; percent: number; chunk: number };

export type RecordingSettings = { segment: number; hot_window: number };

export type FilesSettings = { min_size: number; max_wait: number };

export type UploadLimits = { max_rate: number; concurrency: number };

export type CameraUse = {
  name: string;
  hot_window: number;
  max_pending: number;
  here: boolean;
  memory: number;
  pending: number;
  segments: number;
  pending_segments: number;
};

export type SystemInfo = { total: number; available: number; budget: number; used: number; rate: number };

export type Extras = {
  enabled?: boolean;
  motion: boolean;
  detection: boolean;
  events: boolean;
  types?: Record<string, boolean>;
  cameras?: Record<string, boolean>;
};

export type SettingsData = {
  storage: string;
  kinds: StorageForm[];
  disks: Disk[];
  memory: MemorySettings;
  recording: RecordingSettings;
  recording_mixed: boolean;
  cameras: CameraUse[];
  files: FilesSettings;
  limits: UploadLimits;
  system: SystemInfo;
  persistent: boolean;
  mesh: boolean;
  extras: Extras;
  alerts?: AlertSettings;
};

export type AlertSettings = {
  email: string;
  host: string;
  port: number;
  username: string;
  from: string;
  ca: string;
  after: number; // seconds
  has_password?: boolean;
};

export type RetentionSettings = {
  enabled: boolean;
  days: number;
  max_size: number;
  min_free: number;
  quiet_days: number;
  camera_days: Record<string, number>;
};

export type StorageUse = { recordings: number; bytes: number; oldest?: string };

export type ArchiveStats = {
  supported: boolean;
  ready: boolean;
  recordings: number;
  bytes: number;
  cameras: Record<string, StorageUse>;
  quota_total?: number;
  quota_used?: number;
  deleted?: number;
  deleted_bytes?: number;
  last_error?: string;
};

export type RetentionData = { settings: RetentionSettings; storage: ArchiveStats; cameras?: string[] | null };

export type RetentionPreview = {
  recordings: number;
  bytes: number;
  cameras: Record<string, number>;
  until?: string;
};

export type DiscoveryFound = { address: string; like: string; mac?: string; problem?: string };

export type DiscoveryAdded = { name: string; address: string; like: string };

export type DeclaredCamera = { name: string; address: string; source: "yaml" | "discovered" | "manual"; audio?: boolean; sound_detection?: boolean; sound_trigger?: number; sound_level?: number };

export type DiscoveryData = {
  auto: boolean;
  scanning: boolean;
  last?: string;
  found: DiscoveryFound[];
  added: DiscoveryAdded[];
  cameras: string[];
  declared?: DeclaredCamera[];
};

export type GpuChoice = {
  device: string;
  active: boolean;
  reason?: string;
  encodes: boolean;
  encode_reason?: string;
};

export type GpuStatus = GpuChoice & {
  mode: string;
  checking: boolean;
  own: Record<string, string>;
  choices: Record<string, GpuChoice>;
  all_cameras: string[];
  cameras: string[];
  fallbacks: { camera: string; reason: string }[];
  detector?: { device: string; model: string; runtime?: string; reason?: string; error?: string };
};

export type Feedback = { kind: "ok" | "error" | "info" | "warning"; text: string };
