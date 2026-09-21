// System: the node's own status, which carries the configured node id, and the
// overview workflows (metrics, cameras, mesh, storage, logs) the page now has.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

test("System shows the node id card", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/#/system");

  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByText("aerie-e2e", { exact: true })).toBeVisible();
  await expect(page.getByText("health: ok")).toBeVisible();
  await expect(page.getByText("Memory", { exact: true }).first()).toBeVisible();
});

// --- Fixtures for the mocked workflows ---------------------------------------

const status = {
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
      runtime: { state: "streaming", source: "rtsp", since: "2026-12-22T08:00:00Z", restarts: 2, fps: 25, last_error: "late frames" },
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
          clients: 2,
          viewers: 1,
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
        },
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
      },
    ],
    stats: { sent: 20, received: 18, rejected: 2 },
  },
};

const overview = {
  node: "lab",
  mesh: true,
  settling: false,
  failure_timeout: 15,
  pool_version: 7,
  discovery: { auto: true, last: "2026-12-22T08:00:00Z", found: 2, added: 1 },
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
      links: { edge: { rtt: 2.5, loss: 0.05, hops: 1 } },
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
      },
    },
    {
      id: "edge",
      self: false,
      addr: "192.0.2.20:5000",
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
      links: { alpha: { rtt: 3.5, loss: 0, hops: 1 } },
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
        size: 1_000_000,
        sent: 500_000,
        attempts: 2,
        started: "2026-12-22T08:21:02Z",
      },
    ],
    log: [
      { time: "2026-12-22T08:20:30Z", camera: "cam0", key: "cam0/2026/12/22/ok_m64.ts", size: 1_200_000, sent: 1_200_000, attempt: 1, ok: true, duration: 0.014 },
      { time: "2026-12-22T08:19:30Z", camera: "cam1", key: "cam1/2026/12/22/fail_m64.ts", size: 800_000, sent: 0, attempt: 3, ok: false, duration: 30, error: "503 slow down" },
    ],
  },
};

const stats = {
  service: { uptime: 3725, version: "0.16.3-aerie", last_updated: 1_797_907_000 },
  cameras: { cam0: { camera_fps: 25, process_fps: 2 }, cam1: { camera_fps: 0, process_fps: 0 } },
};
const history = [
  stats,
  {
    service: { uptime: 3710, version: "0.16.3-aerie", last_updated: 1_797_906_985 },
    cameras: { cam0: { camera_fps: 24, process_fps: 1.5 }, cam1: { camera_fps: 0, process_fps: 0 } },
  },
];

const standaloneStatus = {
  ...status,
  node: "solo",
  mesh: undefined,
  cameras: [],
  archive: { supported: false, ready: false, recordings: 0, bytes: 0, cameras: {} },
  upload: { sink: "", queued: 0, in_flight: 0, uploaded: 0, bytes: 0, failures: 0 },
  buffer: { used: 0, evicted_from_hot_window: 0, evicted_before_upload: 0 },
};

const standaloneOverview = {
  node: "solo",
  mesh: false,
  settling: false,
  failure_timeout: 0,
  pool_version: 7,
  discovery: { auto: false, found: 0, added: 0 },
  storage: { type: "s3", name: "S3 storage", detail: "media", total: 0, used: 0, recordings: 0, bytes: 0, queued: 0, failures: 0 },
  nodes: [
    {
      id: "solo",
      self: true,
      up: 120,
      seen: 0,
      weight: 1,
      platform: "darwin",
      leader: true,
      labels: [],
      mem_budget: 1_000_000_000,
      pool_version: 7,
      load: { cores: 10, cpu: -1, own: 0.4, upload: 150_000, net_in: -1, net_out: -1, disk_read: -1, disk_write: -1, mem_used: 0, received: 0, sent: 0, disk_total: 0, disk_free: 0, clients: 1, viewers: 0 },
    },
  ],
  cameras: [
    {
      name: "cam0",
      owner: "solo",
      active: "solo",
      rate: 250_000,
      motion: false,
      fps: 25,
      upload: true,
      on: true,
      memory_bytes: 0,
      pending_bytes: 0,
      pending_segments: 0,
    },
  ],
  uploads: { cameras: [], in_progress: [], log: [] },
};

type MockOptions = {
  status?: unknown;
  overview?: unknown;
  statusError?: string;
  overviewError?: string;
  optionalUnsupported?: boolean;
};

// mockSystem answers every API request the System page makes so workflows are
// deterministic without recordings or an extended API.
async function mockSystem(page: Page, opts: MockOptions = {}) {
  const node = String((opts.status as { node?: string } | undefined)?.node ?? "lab");
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node } }));
  await page.route("**/api/aerie/stats", (route) =>
    opts.statusError
      ? route.fulfill({ status: 500, json: { message: opts.statusError } })
      : route.fulfill({ json: opts.status ?? status }),
  );
  await page.route("**/api/aerie/overview", (route) =>
    opts.overviewError
      ? route.fulfill({ status: 500, json: { message: opts.overviewError } })
      : route.fulfill({ json: opts.overview ?? overview }),
  );
  if (opts.optionalUnsupported) {
    await page.route("**/api/version", (route) =>
      route.fulfill({ status: 404, contentType: "text/plain", body: "404 page not found\n" }),
    );
    // On a standalone node /api/stats serves Aerie's own status shape rather
    // than extended stats, and the other extended routes are not registered.
    await page.route("**/api/stats", (route) => route.fulfill({ json: opts.status ?? standaloneStatus }));
    for (const endpoint of [
      "**/api/stats/history",
      "**/api/recordings/summary*",
      "**/api/recordings/storage",
      "**/api/logs/aerie",
    ]) {
      await page.route(endpoint, (route) =>
        route.fulfill({ status: 404, contentType: "text/plain", body: "404 page not found\n" }),
      );
    }
    return;
  }
  await page.route("**/api/version", (route) => route.fulfill({ status: 200, contentType: "text/plain", body: "0.16.3-aerie" }));
  await page.route("**/api/stats", (route) => route.fulfill({ json: stats }));
  await page.route("**/api/stats/history", (route) => route.fulfill({ json: history }));
  await page.route("**/api/recordings/summary*", (route) => {
    const timezone = new URL(route.request().url()).searchParams.get("timezone");
    if (!timezone) return route.fulfill({ status: 400, json: { message: "timezone is required" } });
    return route.fulfill({ json: { "2026-12-20": true, "2026-12-21": true, "2026-12-19": false } });
  });
  await page.route("**/api/recordings/storage", (route) =>
    route.fulfill({
      json: {
        cam0: { usage: 2500, bandwidth: 123.4, usage_percent: 100 },
        cam1: { usage: 500, bandwidth: 12.5, usage_percent: 20 },
      },
    }),
  );
  await page.route("**/api/logs/aerie", (route) =>
    route.fulfill({ json: { lines: ["Aerie logs to its standard error; see docker logs."], totalLines: 1 } }),
  );
}

// --- Workflows ---------------------------------------------------------------

test("System shows overview, charts, cameras, mesh, storage and logs from the API", async ({ page }) => {
  const summaryRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/recordings/summary")) summaryRequests.push(req.url());
  });
  await mockSystem(page);
  await page.goto("/aerie/#/system");

  // Hero identity, tags and controls.
  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page).toHaveTitle("General Stats - Aerie");
  for (const text of ["lab", "pool v7", "health: ok", "v0.16.3-aerie", "up 1h 2m", "mesh · 2 devices", "leader: alpha"]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(page.getByText(/Last refreshed: /)).toBeVisible();
  await expect(page.getByRole("switch", { name: "Refresh every 5 seconds" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh now" })).toBeVisible();

  // Metric cards.
  for (const title of ["Memory", "Upload", "Archive", "Buffer"]) {
    await expect(page.locator(".ant-card-head-title", { hasText: new RegExp(`^${title}$`) }).first()).toBeVisible();
  }
  await expect(page.getByText("Uploads are failing")).toBeVisible();
  await expect(page.getByText("s3 timeout").first()).toBeVisible();
  await expect(page.getByText("The archive reports an error").first()).toBeVisible();

  // Resource history charts are drawn or show an honest placeholder.
  for (const name of [
    "Memory used over time",
    "CPU over time",
    "Upload rate over time",
    "Camera FPS over time",
    "Network over time",
    "Disk I/O over time",
    "Buffer memory over time",
    "Pending upload over time",
  ]) {
    await expect(page.getByRole("img", { name })).toBeVisible();
  }
  await expect(page.getByText("last 5 min").first()).toBeVisible();
  await expect(page.getByText("This node", { exact: true })).toBeVisible();
  await expect(page.getByText("auto · 2 found · 1 added")).toBeVisible();
  await expect(page.getByText("Pipeline")).toBeVisible();

  // Cameras table: active recorder, moving state, queue failures without expanding.
  await expect(page.getByRole("heading", { name: "Cameras" })).toBeVisible();
  await expect(page.locator(".ant-table-thead th", { hasText: "Recording" }).first()).toBeVisible();
  await expect(page.getByText("on edge", { exact: true })).toBeVisible();
  await expect(page.getByText("Moving to edge-2")).toBeVisible();
  await expect(page.getByText("on edge-2")).toHaveCount(0);
  await expect(page.getByText("2 failures").first()).toBeVisible();
  await expect(page.getByText("s3 timeout").first()).toBeVisible();
  await expect(page.getByText("late frames").first()).toBeVisible();
  await page.getByRole("button", { name: "Show details for cam0" }).click();
  await expect(page.getByText("Memory buffer", { exact: true })).toBeVisible();
  await expect(page.getByText("Hot window", { exact: true })).toBeVisible();
  await expect(page.getByText("123.4 MB/h").first()).toBeVisible();
  await expect(page.getByText("Assigned owner", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Camera FPS history" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Motion FPS history" })).toBeVisible();
  await expect(page).toHaveURL(/view=cameras&camera=cam0/);

  // Mesh.
  await expect(page.getByRole("heading", { name: "Mesh" })).toBeVisible();
  await expect(page.getByText("2 members", { exact: true })).toBeVisible();
  await expect(page.getByText("Heartbeats: 20 sent · 18 received · 2 rejected")).toBeVisible();
  await expect(page.getByText("edge · 2.5 ms · 5% loss · 1 hop")).toBeVisible();
  await page.getByRole("button", { name: "Show node details for edge" }).click();
  await expect(page.getByText("Identity and heartbeat")).toBeVisible();
  await expect(page.getByText("cam1/2026/12/22/clip_m64.ts").last()).toBeVisible();

  // Storage: quota-based share plus Other and Unused quota rows.
  await expect(page.getByRole("heading", { name: "Storage" })).toBeVisible();
  await expect(page.getByText("Storage target")).toBeVisible();
  await expect(page.getByText("3.0 GB of 4.0 GB").first()).toBeVisible();
  await expect(page.getByText("bucket is read only")).toBeVisible();
  await expect(page.getByText("By camera")).toBeVisible();
  await expect(page.getByText("12.5 MB/h")).toBeVisible();
  await expect(page.getByText("62.5%").first()).toBeVisible();
  await expect(page.getByText("Other", { exact: true })).toBeVisible();
  await expect(page.getByText("Unused", { exact: true })).toBeVisible();
  await expect(page.getByText("25.0%")).toBeVisible();
  const summaryUrl = new URL(summaryRequests[0]);
  expect(summaryUrl.searchParams.get("timezone")).toBeTruthy();

  // Logs and section navigation.
  await expect(page.getByRole("heading", { name: "Activity & logs" })).toBeVisible();
  await expect(page.getByText("Some recent uploads failed")).toBeVisible();
  await expect(page.getByText("cam0/2026/12/22/ok_m64.ts")).toBeVisible();
  await expect(page.locator("pre.sys-log-pre")).toContainText("Aerie logs to its standard error");
  await page.locator(".sys-nav .ant-segmented-item").filter({ hasText: "Logs" }).click();
  await expect(page).toHaveURL(/view=logs/);
  await expect(page).toHaveTitle("Logs - Aerie");
  await expect(page.getByText("Upload activity")).toBeVisible();

  // The shared header gets a solid surface while the System page is open.
  await expect
    .poll(() => page.locator(".header").evaluate((el) => el.classList.contains("sys-header-solid")))
    .toBe(true);
});

test("System keeps the page usable and warns when the overview is unreadable", async ({ page }) => {
  await mockSystem(page, { overviewError: "overview broken" });
  await page.goto("/aerie/#/system");

  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByText("The node overview cannot be read")).toBeVisible();
  await expect(page.getByText("overview broken", { exact: true })).toBeVisible();
  await expect(page.getByText("The node overview is unavailable: overview broken")).toBeVisible();
  await expect(page.getByText("cam0", { exact: true }).first()).toBeVisible();
  // With the overview unreadable the active node is unknown, so the recorder
  // falls back to the camera's assigned owner edge-2.
  await expect(page.getByText("on edge-2")).toBeVisible();
});

test("System reports an unreadable node status", async ({ page }) => {
  await mockSystem(page, { statusError: "node unreachable" });
  await page.goto("/aerie/#/system");

  await expect(page.getByText("The node's status cannot be read")).toBeVisible();
  await expect(page.getByText("node unreachable")).toBeVisible();
});

test("System shows an honest empty standalone state when optional APIs are unsupported", async ({ page }) => {
  const optionalRequests: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/stats/history") || path.startsWith("/api/recordings/") || path.startsWith("/api/logs/")) {
      optionalRequests.push(path);
    }
  });
  await mockSystem(page, {
    status: standaloneStatus,
    overview: standaloneOverview,
    optionalUnsupported: true,
  });
  await page.goto("/aerie/#/system");

  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByText("solo", { exact: true })).toBeVisible();
  await expect(page.getByText("standalone").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mesh" })).toHaveCount(0);
  await expect(page.getByText("extended stats API is off on this node", { exact: true })).toBeVisible();
  await expect(page.getByText(/Not available – extended stats API is off/).first()).toBeVisible();
  await expect(page.getByText("404 page not found")).toHaveCount(0);
  await expect(page.getByText("Not supported", { exact: true })).toBeVisible();
  await expect(page.getByText("not measured on this platform").first()).toBeVisible();
  await expect(page.getByText("Recording listing is not supported by this storage; quota and recording counts stay empty.")).toBeVisible();
  await expect(page.getByText("unavailable", { exact: true }).first()).toBeVisible();
  // Machine CPU/network counters are -1 on darwin: Aerie own CPU and camera +
  // upload traffic are shown instead.
  await expect(page.getByText("Aerie traffic (camera + upload rates)")).toBeVisible();
  await expect(page.getByText("↓ 250 KB/s ↑ 150 KB/s")).toBeVisible();
  await expect(page.getByText("0.4% Aerie")).toBeVisible();
  await expect(page.locator("#system-cameras .ant-empty-description")).toHaveText("No data");
  expect(optionalRequests).toEqual([]);
});

test("System section navigation pushes history, titles each view and re-click scrolls to the top", async ({ page }) => {
  await mockSystem(page);
  await page.goto("/aerie/#/system");
  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page).toHaveTitle("General Stats - Aerie");

  await page.locator(".sys-nav .ant-segmented-item").filter({ hasText: "Storage" }).click();
  await expect(page).toHaveURL(/view=storage/);
  await expect(page).toHaveTitle("Storage Stats - Aerie");

  await page.locator(".sys-nav .ant-segmented-item").filter({ hasText: "Logs" }).click();
  await expect(page).toHaveURL(/view=logs/);
  await expect(page).toHaveTitle("Logs - Aerie");

  await page.goBack();
  await expect(page).toHaveURL(/view=storage/);
  await expect(page).toHaveTitle("Storage Stats - Aerie");

  await page.locator(".sys-nav .ant-segmented-item").filter({ hasText: "Overview" }).click();
  await expect(page).not.toHaveURL(/view=/);
  await expect(page).toHaveTitle("General Stats - Aerie");
  // The shell scrolls the page inside the #main pane, not the window.
  const mainTop = () => page.evaluate(() => document.getElementById("main")!.scrollTop);
  const startTop = await mainTop();
  await page.evaluate(() => {
    const main = document.getElementById("main")!;
    main.scrollTop = main.scrollHeight;
  });
  await expect.poll(mainTop).toBeGreaterThan(startTop + 100);
  await page.locator(".sys-nav .ant-segmented-item").filter({ hasText: "Overview" }).click();
  await expect.poll(mainTop).toBeLessThanOrEqual(startTop + 2);
});

test("System Refresh now shows a spinner and updates Last refreshed", async ({ page }) => {
  await mockSystem(page);
  await page.goto("/aerie/#/system");
  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  const button = page.getByRole("button", { name: "Refresh now" });
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute("aria-busy", "false");
  await expect(page.locator(".sys-updated")).toHaveText(/Last refreshed: /);
  const before = await page.locator(".sys-updated").textContent();

  // Delayed stats answer: the button must show its spinner while in flight.
  await page.route("**/api/aerie/stats", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ json: status });
  });
  await page.waitForTimeout(1100);
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await expect(button).toBeDisabled();
  await expect(button.locator(".ant-btn-loading-icon")).toBeVisible();
  await expect(button).toHaveAttribute("aria-busy", "false", { timeout: 5000 });
  await expect(button).toBeEnabled();
  await expect(page.locator(".sys-updated")).not.toHaveText(before ?? "");
});

test("System charts show a hover/focus readout and are keyboard focusable", async ({ page }) => {
  await mockSystem(page);
  await page.goto("/aerie/#/system");
  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByText("last 5 min").first()).toBeVisible();

  const cpuChart = page.getByRole("img", { name: "CPU over time" });
  await expect(cpuChart).toHaveAttribute("tabindex", "0");
  await cpuChart.hover({ position: { x: 60, y: 15 } });
  await expect(page.locator(".sys-spark-readout").first()).toBeVisible();
  await expect(page.locator(".sys-spark-readout").first()).toContainText("Machine 12.0%");

  await page.mouse.move(5, 5);
  await expect(page.locator(".sys-spark-readout")).toHaveCount(0);

  const memoryChart = page.getByRole("img", { name: "Memory used over time" });
  await memoryChart.focus();
  await expect(memoryChart).toBeFocused();
  await expect(page.locator(".sys-spark-readout").first()).toContainText("20.0%");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sys-spark-readout")).toHaveCount(0);
});

test("System ellipsizes long object keys and camera URLs with full titles", async ({ page }) => {
  const longKey = `cam0/2026/12/22/${"very_long_segment_".repeat(10)}clip_m64.ts`;
  const longUrl = `rtsp://192.0.2.10/${"very-long-path/".repeat(12)}cam0`;
  const longStatus = {
    ...status,
    cameras: status.cameras.map((c) => (c.name === "cam0" ? { ...c, url: longUrl } : c)),
  };
  const longOverview = {
    ...overview,
    uploads: {
      ...overview.uploads,
      log: [{ ...overview.uploads.log[0], key: longKey }, ...overview.uploads.log.slice(1)],
    },
  };
  await mockSystem(page, { status: longStatus, overview: longOverview });
  await page.goto("/aerie/#/system");
  await expect(page.getByText(longKey)).toBeVisible();
  const keyInfo = await page.getByText(longKey).evaluate((el) => ({
    display: getComputedStyle(el).display,
    width: el.getBoundingClientRect().width,
    title: el.getAttribute("title"),
  }));
  expect(keyInfo.display).toBe("inline-block");
  expect(keyInfo.width).toBeLessThanOrEqual(320);
  expect(keyInfo.title).toBe(longKey);

  const urlInfo = await page.getByText(longUrl).evaluate((el) => ({
    display: getComputedStyle(el).display,
    width: el.getBoundingClientRect().width,
    title: el.getAttribute("title"),
  }));
  expect(urlInfo.display).toBe("inline-block");
  expect(urlInfo.width).toBeLessThanOrEqual(200);
  expect(urlInfo.title).toBe(longUrl);
});

test("System mesh marks weak links and lists all recent uploads", async ({ page }) => {
  const ten = Array.from({ length: 10 }, (_, i) => ({
    time: "2026-12-22T08:20:30Z",
    camera: "cam1",
    key: `cam1/2026/12/22/clip_${i}_m64.ts`,
    size: 1_000_000,
    sent: 1_000_000,
    attempt: 1,
    ok: true,
    duration: 0.25,
  }));
  const weakOverview = {
    ...overview,
    nodes: overview.nodes.map((n) =>
      n.id === "alpha" ? { ...n, links: { edge: { rtt: 300, loss: 0.25, hops: 2 } } } : n,
    ),
  };
  const logStatus = {
    ...status,
    mesh: {
      ...status.mesh,
      members: status.mesh.members.map((m) =>
        m.id === "alpha"
          ? { ...m, links: { edge: { rtt: 300, loss: 0.25, hops: 2 } } }
          : m.id === "edge"
            ? { ...m, load: { ...m.load, upload_log: ten } }
            : m,
      ),
    },
  };
  await mockSystem(page, { status: logStatus, overview: weakOverview });
  await page.goto("/aerie/#/system");
  await expect(page.getByRole("heading", { name: "Mesh" })).toBeVisible();
  const weak = page.getByText(/⚠ edge/);
  await expect(weak).toBeVisible();
  await expect(weak).toHaveClass(/ant-tag-warning/);
  await expect(weak).toContainText("300.0 ms · 25% loss · 2 hops");
  await expect(page.getByLabel("Weak link to edge: 25% loss, 300.0 ms")).toBeVisible();
  await page.getByRole("button", { name: "Show node details for edge" }).click();
  for (let i = 0; i < 10; i++) {
    await expect(page.getByText(`cam1/2026/12/22/clip_${i}_m64.ts`)).toBeVisible();
  }
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("System uses camera and mesh cards and expands details on a phone", async ({ page }) => {
    await mockSystem(page);
    await page.goto("/aerie/#/system");

    await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    // Cameras render as cards, not a table.
    await page.getByRole("heading", { name: "Cameras" }).scrollIntoViewIfNeeded();
    await expect(page.locator("#system-cameras .ant-table")).toHaveCount(0);
    const camCard = page
      .locator("#system-cameras .ant-card")
      .filter({ has: page.locator(".ant-card-head-title", { hasText: /^cam0/ }) })
      .first();
    await expect(camCard).toBeVisible();
    await expect(camCard.getByText("25.0 fps")).toBeVisible();
    await expect(camCard.getByText("streaming")).toBeVisible();
    const moveCard = page
      .locator("#system-cameras .ant-card")
      .filter({ has: page.locator(".ant-card-head-title", { hasText: /^cam1/ }) })
      .first();
    await expect(moveCard.getByText("on edge")).toBeVisible();
    await expect(moveCard.getByText("Moving to edge-2")).toBeVisible();
    await expect(camCard.getByText("2 failures")).toBeVisible();
    await camCard.getByRole("button", { name: "Show details for cam0" }).click();
    await expect(camCard.getByText("Memory buffer")).toBeVisible();
    await expect(camCard.getByText("Hot window")).toBeVisible();
    await expect(camCard.getByRole("img", { name: "Camera FPS history" })).toBeVisible();
    await expect(page).toHaveURL(/view=cameras&camera=cam0/);

    // Mesh members render as cards with their links and expandable detail.
    await page.getByRole("heading", { name: "Mesh" }).scrollIntoViewIfNeeded();
    await expect(page.locator("#system-mesh .ant-table")).toHaveCount(0);
    const edgeCard = page
      .locator("#system-mesh .ant-card")
      .filter({ has: page.locator(".ant-card-head-title", { hasText: /^edge/ }) })
      .first();
    await expect(edgeCard).toBeVisible();
    await expect(edgeCard.getByText("alpha · 3.5 ms · 1 hop")).toBeVisible();
    await edgeCard.getByRole("button", { name: "Show node details for edge" }).click();
    await expect(edgeCard.getByText("Identity and heartbeat")).toBeVisible();

    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("System truncates long object keys and camera URLs without horizontal overflow on a phone", async ({ page }) => {
    const longKey = `cam0/2026/12/22/${"very_long_segment_".repeat(10)}clip_m64.ts`;
    const longUrl = `rtsp://192.0.2.10/${"very-long-path/".repeat(12)}cam0`;
    const longStatus = {
      ...status,
      cameras: status.cameras.map((c) => (c.name === "cam0" ? { ...c, url: longUrl } : c)),
    };
    const longOverview = {
      ...overview,
      uploads: {
        ...overview.uploads,
        log: [{ ...overview.uploads.log[0], key: longKey }, ...overview.uploads.log.slice(1)],
      },
    };
    await mockSystem(page, { status: longStatus, overview: longOverview });
    await page.goto("/aerie/#/system");
    await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
    const key = page.getByText(longKey);
    await key.scrollIntoViewIfNeeded();
    const info = await key.evaluate((el) => ({
      display: getComputedStyle(el).display,
      width: el.getBoundingClientRect().width,
      title: el.getAttribute("title"),
    }));
    expect(info.display).toBe("inline-block");
    expect(info.width).toBeLessThanOrEqual(320);
    expect(info.title).toBe(longKey);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
