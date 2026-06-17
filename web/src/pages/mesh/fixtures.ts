// Deterministic overview fixtures shared by the Mesh tests.
import type { Load, Overview, OverviewCamera, OverviewNode } from "./types";

// A fixed instant so elapsed times and history timestamps are predictable.
export const NOW = 1_700_000_000_000;

export const labLoad: Load = {
  cores: 8,
  cpu: 12.4,
  own: 3.1,
  net_in: -1,
  net_out: -1,
  disk_read: 1000,
  disk_write: 2000,
  mem_used: 150_000_000,
  pressure: false,
  upload: 2_500_000,
  received: 100_000_000,
  sent: 50_000_000,
  disk_total: 500_000_000_000,
  disk_free: 100_000_000_000,
  clients: 2,
  viewers: 1,
  cameras: { cam0: 1_200_000 },
  motion: ["cam0"],
  buffers: { cam0: { segments: 4, bytes: 150_000_000, pending: 25_000_000, pending_segments: 2 } },
  upload_queues: [
    {
      camera: "cam0",
      ready_files: 2,
      ready_bytes: 10_000_000,
      staged_files: 1,
      staged_bytes: 2_000_000,
      inflight_files: 1,
      inflight_bytes: 4_000_000,
      uploaded: 3,
      uploaded_bytes: 3_000_000_000,
      failures: 2,
    },
    { camera: "cam9" },
  ],
  upload_active: [
    {
      id: 1,
      camera: "cam0",
      key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m11_recording_long_name.ts",
      size: 4_000_000,
      sent: 1_000_000,
      attempts: 2,
      started: new Date(NOW - 45_000).toISOString(),
    },
  ],
};

export const phoneLoad: Load = {
  cores: 4,
  cpu: 40,
  own: 20,
  net_in: 300_000,
  net_out: 120_000,
  disk_read: -1,
  disk_write: -1,
  mem_used: 20_000_000,
  pressure: true,
  upload: 0,
  received: 0,
  sent: 0,
  disk_total: 0,
  disk_free: 0,
  clients: 0,
  viewers: 0,
  cameras: { cam1: 400_000 },
  buffers: { cam1: { segments: 1, bytes: 5_000_000, pending: 0, pending_segments: 0 } },
  upload_queues: [],
  upload_active: [],
};

export const labNode: OverviewNode = {
  id: "lab",
  self: true,
  up: 125,
  seen: 0,
  ffmpeg: true,
  draining: false,
  leader: true,
  platform: "darwin",
  mem_budget: 256_000_000,
  load: labLoad,
  links: { phone: { rtt: 8.4, loss: 0.02, hops: 2 } },
};

export const phoneNode: OverviewNode = {
  id: "phone",
  self: false,
  addr: "192.168.1.5:8971",
  up: 300,
  seen: 0.4,
  ffmpeg: false,
  draining: true,
  leader: false,
  platform: "android",
  battery: { level: 80, charging: false },
  mem_budget: 100_000_000,
  load: phoneLoad,
  links: { lab: { rtt: 12.6, loss: 0.15, hops: 2 } },
};

export const cameras: OverviewCamera[] = [
  {
    name: "cam0",
    owner: "lab",
    active: "lab",
    rate: 1_200_000,
    motion: true,
    fps: 25,
    upload: true,
    on: true,
    memory_bytes: 150_000_000,
    pending_bytes: 25_000_000,
    pending_segments: 2,
    queue: { camera: "cam0", ready_files: 2, inflight_files: 1, staged_files: 1, failures: 1, ready_bytes: 10_000_000 },
  },
  {
    name: "cam1",
    owner: "phone",
    active: "phone",
    rate: 400_000,
    motion: false,
    fps: 25,
    upload: true,
    on: true,
    memory_bytes: 50_000_000,
    pending_bytes: 0,
    queue: { camera: "cam1", ready_files: 0, inflight_files: 0, staged_files: 0 },
  },
  { name: "garage", owner: "lab", active: "", rate: 0, motion: false, on: true, error: "connect refused" },
  { name: "cam3", owner: "lab", active: "", rate: 0, motion: false, on: false },
];

// makeOverview is a two-node mesh with traffic, queues, an upload in flight
// and an upload log with one success and one failure.
export function makeOverview(): Overview {
  return {
    node: "lab",
    mesh: true,
    failure_timeout: 15,
    nodes: [structuredClone(labNode), structuredClone(phoneNode)],
    cameras: structuredClone(cameras),
    storage: {
      type: "s3",
      name: "S3 storage",
      detail: "aerie",
      total: 100_000_000_000,
      used: 40_000_000_000,
      recordings: 12,
      bytes: 3_200_000_000,
      queued: 0,
      failures: 0,
    },
    uploads: {
      cameras: [structuredClone(labLoad.upload_queues![0])],
      in_progress: [
        {
          id: 1,
          camera: "cam0",
          key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m11_recording_long_name.ts",
          size: 4_000_000,
          sent: 1_000_000,
          attempts: 2,
          started: new Date(NOW - 45_000).toISOString(),
        },
      ],
      log: [
        {
          time: new Date(NOW - 30_000).toISOString(),
          camera: "cam0",
          key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m10.ts",
          size: 2_000_000,
          ok: true,
          duration: 0.5,
        },
        {
          time: new Date(NOW - 60_000).toISOString(),
          camera: "cam1",
          key: "cam1/2026/12/22/02/20261222T023100.000Z_phone_1_m9.ts",
          size: 1_500_000,
          ok: false,
          error: "HTTP 500",
          duration: 0.8,
        },
      ],
    },
    pool_version: 4,
  };
}

// makeAloneOverview is a single node that works alone: no mesh, no cameras,
// no buffers, no uploads, only Aerie's own processor use and network traffic.
export function makeAloneOverview(): Overview {
  return {
    node: "solo",
    mesh: false,
    nodes: [
      {
        id: "solo",
        self: true,
        up: 30,
        seen: 0,
        ffmpeg: false,
        draining: false,
        leader: true,
        platform: "linux",
        mem_budget: 64_000_000,
        load: {
          cpu: -1,
          own: 25,
          net_in: -1,
          net_out: -1,
          disk_read: -1,
          disk_write: -1,
          mem_used: 0,
          pressure: false,
          upload: 0,
          received: 0,
          sent: 0,
          clients: 0,
          viewers: 0,
          cameras: {},
          buffers: {},
          upload_queues: [],
          upload_active: [],
        },
        links: null,
      },
    ],
    cameras: [],
    storage: { type: "discard", name: "Memory only", total: 0, used: 0, recordings: 0, bytes: 0 },
    uploads: { cameras: [], in_progress: [], log: [] },
  };
}
