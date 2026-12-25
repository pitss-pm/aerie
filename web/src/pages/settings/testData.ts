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
    limits: { max_rate: 0, concurrency: 4 },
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
    cameras: ["front", "garden"],
    ...overrides,
  };
}

export function makeConfig() {
  return {
    cameras: {
      cam0: {
        name: "cam0",
        enabled: true,
        enabled_in_config: true,
        detect: { enabled: true, width: 1280, height: 720, fps: 5 },
        motion: {
          enabled: true,
          threshold: 30,
          contour_area: 10,
          improve_contrast: true,
          frame_height: 100,
          lightning_threshold: 0.8,
          delta_alpha: 0.2,
          frame_alpha: 0.01,
          mask: "",
        },
        record: { enabled: true, retain: { days: 7, mode: "motion" } },
        snapshots: { enabled: true, clean_copy: true, bounding_box: true, timestamp: false, quality: 70 },
        review: {
          alerts: { enabled: true, labels: ["person", "car"], required_zones: [] },
          detections: { enabled: true, required_zones: [] },
        },
        audio: { enabled: false, listen: ["bark", "speech"] },
        objects: { track: ["person"], mask: "" },
        zones: {
          driveway: {
            objects: ["person", "car"],
            color: [255, 0, 0],
            coordinates: [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ],
          },
          yard: {
            objects: [],
            color: [0, 255, 0],
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
        },
        ffmpeg: { inputs: [{ path: "rtsp://127.0.0.1:8554/cam0", roles: ["record", "detect"] }] },
        live: { streams: { cam0: "cam0" } },
      },
      cam1: {
        name: "cam1",
        enabled: false,
        enabled_in_config: true,
        detect: { enabled: false, width: 640, height: 360, fps: 2 },
        motion: {
          enabled: true,
          threshold: 25,
          contour_area: 12,
          improve_contrast: false,
          frame_height: 80,
          mask: "0,0,100,0,100,100",
        },
        record: { enabled: false, retain: { days: 0, mode: "all" } },
        snapshots: { enabled: false, clean_copy: false },
        review: {
          alerts: { enabled: false, required_zones: [] },
          detections: { enabled: false, required_zones: [] },
        },
        audio: { enabled: false },
        objects: { track: [], mask: [["0.1,0.1", "0.5,0.1", "0.5,0.5"]] },
        zones: {},
        ffmpeg: { inputs: [{ path: "rtsp://127.0.0.1:8554/cam1", roles: ["record"] }] },
      },
    },
    detectors: { cpu1: {}, cpu2: {} },
    model: { model_type: "ssd", width: 320, height: 320 },
    semantic_search: { enabled: false, model: "jinav1", model_size: "small" },
    face_recognition: { enabled: false, model_size: "small" },
    lpr: { enabled: false, model_size: "small" },
    classification: { bird: { enabled: false, threshold: 0.9 } },
    genai: { enabled: false, provider: "openai", model: "gpt-4o" },
    plus: { enabled: false },
    notifications: { enabled: false, enabled_in_config: false, cooldown: 0 },
  };
}
