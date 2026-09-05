// Shared fixtures for the System page unit tests.
import { vi } from "vitest";
import { jsonResponse } from "./helpers";
import type { SystemStatus } from "../hooks/useSystemStatus";
import type { Overview } from "../hooks/useSystemOverview";
import type { SystemDetails, NvrCameraStorage, NvrStats } from "../hooks/useSystemDetails";

export function textResponse(body: string, status = 200, statusText = "OK"): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

// stubViewportWidth makes Ant Design's breakpoints answer for a screen width.
export function stubViewportWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    const matches = (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
    return {
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

export const richStatus: SystemStatus = {
  node: "lab",
  pool_version: 7,
  memory: {
    budget: 1_000_000_000,
    used: 200_000_000,
    min: 67_108_864,
    max: 1_000_000_000,
    system_total: 4_000_000_000,
    system_available: 2_500_000_000,
    source: "auto",
    pressure: true,
    go_heap_in_use: 100_000_000,
    go_memory_limit: 1_000_000_000,
  },
  buffer: { used: 250_000_000, evicted_from_hot_window: 3, evicted_before_upload: 1 },
  upload: {
    sink: "s3://media",
    queued: 2,
    in_flight: 1,
    uploaded: 42,
    bytes: 750_000_000,
    failures: 2,
    last_error: "s3 timeout",
    last_upload: "2026-12-22T08:20:00Z",
  },
  archive: {
    supported: true,
    ready: true,
    recordings: 12,
    bytes: 3_000_000_000,
    quota_total: 4_000_000_000,
    quota_used: 3_000_000_000,
    deleted: 1,
    deleted_bytes: 100_000_000,
    last_error: "index lagging",
    cameras: {
      cam0: { recordings: 10, bytes: 2_500_000_000, oldest: "2026-12-20T10:00:00Z" },
      cam1: { recordings: 2, bytes: 500_000_000, oldest: "2026-12-21T10:00:00Z" },
    },
  },
  cameras: [
    {
      name: "cam0",
      url: "rtsp://192.0.2.10/cam0",
      owner: "lab",
      running_here: true,
      runtime: {
        state: "streaming",
        source: "rtsp",
        since: "2026-12-22T08:00:00Z",
        restarts: 2,
        fps: 25,
        last_error: "late frames",
      },
      buffer: {
        camera: "cam0",
        segments: 5,
        memory_bytes: 250_000_000,
        pending_bytes: 1_200_000,
        pending_segments: 1,
        oldest: "2026-12-22T08:19:00Z",
        newest: "2026-12-22T08:21:00Z",
        last_data: "2026-12-22T08:21:02Z",
        hot_window: "2m0s",
        priority: 0,
        upload: true,
        bytes_in: 900_000_000,
        segments_closed: 60,
        segments_dropped: 2,
        bytes_dropped: 30_000_000,
        segments_uploaded: 42,
        bytes_uploaded: 750_000_000,
      },
    },
    { name: "cam1", url: "rtsp://192.0.2.11/cam1", owner: "edge-2", running_here: false },
  ],
  mesh: {
    members: [
      {
        id: "alpha",
        self: true,
        platform: "linux",
        weight: 2,
        pool_version: 7,
        mem_budget: 1_000_000_000,
        draining: false,
        active: ["cam0"],
        links: { edge: { rtt: 2.5, loss: 0.05, hops: 1, seq: 10, held: 0 } },
        load: {
          cores: 8,
          cpu: 12,
          own: 1.5,
          upload: 150_000,
          received: 1_000_000_000,
          sent: 800_000_000,
          mem_used: 250_000_000,
          pressure: false,
          net_in: 250_000,
          net_out: 120_000,
          disk_read: 1_000_000,
          disk_write: 500_000,
          disk_total: 100_000_000_000,
          disk_free: 40_000_000_000,
          clients: 2,
          viewers: 1,
        },
        first_seen: "2026-12-22T07:00:00Z",
        last_seen: "2026-12-22T08:21:00Z",
      },
      {
        id: "edge",
        self: false,
        platform: "android",
        addr: "192.0.2.20:5000",
        weight: 1,
        pool_version: 7,
        draining: true,
        mem_budget: 500_000_000,
        active: ["cam1"],
        links: { alpha: { rtt: 3.5, loss: 0, hops: 1, seq: 9, held: 100 } },
        load: {
          cores: 4,
          cpu: 40,
          own: 5,
          upload: 80_000,
          received: 500_000_000,
          sent: 450_000_000,
          mem_used: 100_000_000,
          pressure: true,
          clients: 1,
          viewers: 0,
          upload_log: [
            {
              time: "2026-12-22T08:20:30Z",
              camera: "cam1",
              key: "cam1/2026/12/22/clip_m64.ts",
              size: 1_000_000,
              sent: 1_000_000,
              attempt: 1,
              ok: true,
              duration: 0.25,
            },
          ],
        },
        first_seen: "2026-12-22T07:05:00Z",
        last_seen: "2026-12-22T08:21:00Z",
      },
    ],
    stats: { sent: 20, received: 18, rejected: 2 },
  },
};

const richLoad = {
  cores: 8,
  cpu: 12,
  own: 1.5,
  upload: 150_000,
  received: 1_000_000_000,
  sent: 800_000_000,
  mem_used: 250_000_000,
  pressure: false,
  net_in: 250_000,
  net_out: 120_000,
  disk_read: 1_000_000,
  disk_write: 500_000,
  disk_total: 100_000_000_000,
  disk_free: 40_000_000_000,
  clients: 2,
  viewers: 1,
  cameras: { cam0: 250_000 },
  motion: ["cam0"],
  upload_log: [
    {
      time: "2026-12-22T08:20:00Z",
      camera: "cam0",
      key: "cam0/2026/12/22/alpha_m64.ts",
      size: 1_000_000,
      sent: 1_000_000,
      attempt: 1,
      ok: true,
      duration: 0.12,
    },
  ],
};

const edgeUploadLog = {
  time: "2026-12-22T08:20:30Z",
  camera: "cam1",
  key: "cam1/2026/12/22/clip_m64.ts",
  size: 1_000_000,
  sent: 1_000_000,
  attempt: 1,
  ok: true,
  duration: 0.25,
};

export const richOverview: Overview = {
  node: "lab",
  mesh: true,
  settling: false,
  failure_timeout: 15,
  nodes: [
    {
      id: "alpha",
      self: true,
      up: 3725,
      seen: 0.2,
      weight: 2,
      max_cameras: 8,
      ffmpeg: true,
      draining: false,
      leader: true,
      labels: ["gpu"],
      platform: "linux",
      battery: null,
      mem_budget: 1_000_000_000,
      pool_version: 7,
      load: richLoad,
      links: { edge: { rtt: 2.5, loss: 0.05, hops: 1 } },
    },
    {
      id: "edge",
      self: false,
      addr: "192.0.2.20:5000",
      ui: "http://192.0.2.20:5000",
      up: 3600,
      seen: 0.5,
      weight: 1,
      max_cameras: 4,
      ffmpeg: true,
      draining: true,
      leader: false,
      labels: [],
      platform: "android",
      battery: { level: 80, charging: true },
      mem_budget: 500_000_000,
      pool_version: 7,
      load: {
        cores: 4,
        cpu: 40,
        own: 5,
        upload: 80_000,
        received: 500_000_000,
        sent: 450_000_000,
        mem_used: 100_000_000,
        pressure: true,
        clients: 1,
        viewers: 0,
        cameras: { cam1: 100_000 },
        motion: [],
        upload_log: [edgeUploadLog],
      },
      links: { alpha: { rtt: 3.5, loss: 0, hops: 1 } },
    },
  ],
  cameras: [
    {
      name: "cam0",
      owner: "alpha",
      active: "alpha",
      rate: 250_000,
      motion: true,
      fps: 25,
      upload: true,
      on: true,
      memory_bytes: 250_000_000,
      pending_bytes: 1_200_000,
      pending_segments: 1,
      queue: {
        camera: "cam0",
        staged_files: 1,
        staged_segments: 2,
        staged_bytes: 300_000,
        ready_files: 1,
        ready_segments: 1,
        ready_bytes: 1_200_000,
        inflight_files: 1,
        inflight_bytes: 400_000,
        uploaded: 42,
        uploaded_bytes: 750_000_000,
        failures: 2,
        last_upload: "2026-12-22T08:20:00Z",
        last_error: "s3 timeout",
      },
    },
    {
      name: "cam1",
      owner: "edge-2",
      active: "edge",
      rate: 100_000,
      motion: false,
      fps: 20,
      error: "camera reconnecting",
      upload: false,
      on: true,
      memory_bytes: 0,
      pending_bytes: 0,
      pending_segments: 0,
    },
  ],
  storage: {
    type: "s3",
    name: "S3 storage",
    detail: "media",
    total: 4_000_000_000,
    used: 3_000_000_000,
    recordings: 12,
    bytes: 3_000_000_000,
    queued: 2,
    failures: 2,
    last_upload: "2026-12-22T08:20:00Z",
    error: "bucket is read only",
  },
  uploads: {
    cameras: [],
    in_progress: [
      {
        id: 7,
        camera: "cam0",
        key: "cam0/2026/12/22/clip_m64.ts",
        start: "2026-12-22T08:20:50Z",
        end: "2026-12-22T08:20:55Z",
        size: 1_000_000,
        sent: 500_000,
        attempts: 2,
        started: "2026-12-22T08:21:02Z",
      },
    ],
    log: [
      {
        time: "2026-12-22T08:20:30Z",
        camera: "cam0",
        key: "cam0/2026/12/22/ok_m64.ts",
        size: 1_200_000,
        sent: 1_200_000,
        attempt: 1,
        ok: true,
        duration: 0.014,
      },
      {
        time: "2026-12-22T08:19:30Z",
        camera: "cam1",
        key: "cam1/2026/12/22/fail_m64.ts",
        size: 800_000,
        sent: 0,
        attempt: 3,
        ok: false,
        duration: 30,
        error: "503 slow down",
      },
    ],
  },
  pool_version: 7,
  discovery: { auto: true, last: "2026-12-22T08:00:00Z", found: 2, added: 1 },
};

export const richStats: NvrStats = {
  service: { uptime: 3725, version: "0.16.3-aerie", last_updated: 1_797_907_000 },
  cameras: {
    cam0: { camera_fps: 25, process_fps: 2, detection_fps: 0.5 },
    cam1: { camera_fps: 0, process_fps: 0 },
  },
};

export const richHistory: NvrStats[] = [
  richStats,
  {
    service: { uptime: 3710, version: "0.16.3-aerie", last_updated: 1_797_906_985 },
    cameras: { cam0: { camera_fps: 24, process_fps: 1.5 }, cam1: { camera_fps: 0, process_fps: 0 } },
  },
];

export const richStorageByCamera: Record<string, NvrCameraStorage> = {
  cam0: { usage: 2500, bandwidth: 123.4, usage_percent: 100 },
  cam1: { usage: 500, bandwidth: 12.5, usage_percent: 20 },
};

export const richDetails: SystemDetails = {
  version: "0.16.3-aerie",
  stats: richStats,
  history: richHistory,
  recordingDays: ["2026-12-20", "2026-12-21"],
  storageByCamera: richStorageByCamera,
  logs: { lines: ["Aerie logs to its standard error; see docker logs."], totalLines: 1 },
};

type Override = () => Response;

// richAnswer answers the API calls the System page makes from the fixtures.
export function richAnswer(url: string, overrides: Record<string, Override> = {}): Response {
  if (overrides[url]) return overrides[url]();
  if (url.startsWith("/api/recordings/summary")) {
    return jsonResponse({ "2026-12-20": true, "2026-12-21": true });
  }
  switch (url) {
    case "/api/health":
      return jsonResponse({ status: "ok", node: "lab" });
    case "/api/aerie/stats":
      return jsonResponse(richStatus);
    case "/api/aerie/overview":
      return jsonResponse(richOverview);
    case "/api/version":
      return textResponse("0.16.3-aerie");
    case "/api/stats":
      return jsonResponse(richStats);
    case "/api/stats/history":
      return jsonResponse(richHistory);
    case "/api/recordings/storage":
      return jsonResponse(richStorageByCamera);
    case "/api/logs/aerie":
      return jsonResponse({ lines: ["Aerie logs to its standard error; see docker logs."], totalLines: 1 });
    default:
      throw new Error(`unexpected request ${url}`);
  }
}
