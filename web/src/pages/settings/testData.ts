// Fixtures for the Settings unit tests.

import type {
  ArchiveStats,
  DiscoveryData,
  RetentionData,
  RetentionSettings,
  SettingsData,
} from "./types";

export const MB = 1 << 20;
export const GB = 1e9;

export function makeSettings(overrides: Partial<SettingsData> = {}): SettingsData {
  return {
    storage: "s3",
    kinds: [
      { type: "gdrive", prefix: "", client_id: "gid", folder_id: "", has: ["client_secret", "refresh_token"] },
      { type: "onedrive", prefix: "" },
      { type: "dropbox", prefix: "" },
      {
        type: "s3",
        prefix: "",
        endpoint: "http://127.0.0.1:9186",
        region: "",
        bucket: "aerie",
        path_style: true,
        has: ["access_key", "secret_key"],
      },
      { type: "webdav", prefix: "" },
      { type: "azure", prefix: "" },
      { type: "disk", prefix: "", path: "/mnt/disk1" },
      { type: "discard", prefix: "" },
    ],
    disks: [
      { path: "/mnt/disk1", total: 100 * GB, free: 60 * GB },
      { path: "/mnt/bad", total: 0, free: 0, error: "not available" },
    ],
    memory: { min: 64 * MB, max: 256 * MB, percent: 50, chunk: 1024 * 1024 },
    recording: { segment: 5, hot_window: 120 },
    recording_mixed: false,
    cameras: [
      {
        name: "front",
        hot_window: 120,
        max_pending: 0,
        here: true,
        memory: 2 * MB,
        pending: 0,
        segments: 2,
        pending_segments: 0,
      },
      {
        name: "garden",
        hot_window: 60,
        max_pending: 16 * MB,
        here: false,
        memory: 0,
        pending: 0,
        segments: 0,
        pending_segments: 0,
      },
    ],
    files: { min_size: 8 * MB, max_wait: 60 },
    system: { total: 8 * 1024 * MB, available: 4 * 1024 * MB, budget: 512 * MB, used: 128 * MB, rate: 2_000_000 },
    persistent: true,
    mesh: false,
    extras: { motion: true, detection: true, events: true },
    ...overrides,
  };
}

export const defaultRetentionSettings: RetentionSettings = {
  enabled: false,
  days: 30,
  max_size: 0,
  min_free: 0,
  quiet_days: 0,
  camera_days: {},
};

export function makeRetention(
  settingsOverrides: Partial<RetentionSettings> = {},
  storageOverrides: Partial<ArchiveStats> = {},
  cameras: string[] = ["front", "garden"],
): RetentionData {
  return {
    settings: { ...defaultRetentionSettings, ...settingsOverrides },
    storage: {
      supported: true,
      ready: true,
      recordings: 1234,
      bytes: 1_200_000_000,
      cameras: {
        front: { recordings: 1234, bytes: 1_200_000_000, oldest: "2026-12-01T10:00:00Z" },
      },
      quota_total: 10 * GB,
      quota_used: 4 * GB,
      ...storageOverrides,
    },
    cameras,
  };
}

export function makeDiscovery(overrides: Partial<DiscoveryData> = {}): DiscoveryData {
  return {
    auto: false,
    scanning: false,
    last: "2026-12-22T10:00:00Z",
    found: [],
    added: [],
    ...overrides,
  };
}
