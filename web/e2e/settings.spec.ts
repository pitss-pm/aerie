// Settings: the native React + Ant Design page at /aerie/#/settings. The API
// is mocked per test so every workflow is deterministic and can assert the
// exact requests the page sends.
import { expect, test, type Page } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

const MB = 1 << 20;
const GB = 1e9;

type SavedRequest = { method: string; path: string; body: unknown };

type MockState = {
  settings: any;
  retention?: any;
  retentionError?: { status: number; message: string };
  discovery?: any;
  failMutations?: boolean;
  requests: SavedRequest[];
};

function makeSettings(overrides: Record<string, unknown> = {}) {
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
    disks: [{ path: "/mnt/disk1", total: 100 * GB, free: 60 * GB }],
    memory: { min: 64 * MB, max: 256 * MB, percent: 50, chunk: 1024 * 1024 },
    recording: { segment: 5, hot_window: 120 },
    recording_mixed: true,
    cameras: [
      { name: "front", hot_window: 120, max_pending: 0, here: true, memory: 2 * MB, pending: 0, segments: 2, pending_segments: 0 },
      { name: "garden", hot_window: 60, max_pending: 16 * MB, here: false, memory: 0, pending: 0, segments: 0, pending_segments: 0 },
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

function makeRetention(overrides: Record<string, unknown> = {}) {
  return {
    settings: { enabled: false, days: 30, max_size: 0, min_free: 0, quiet_days: 0, camera_days: {}, ...overrides },
    storage: {
      supported: true,
      ready: true,
      recordings: 1234,
      bytes: 1_200_000_000,
      cameras: { front: { recordings: 1234, bytes: 1_200_000_000, oldest: "2026-12-01T10:00:00Z" } },
      quota_total: 10 * GB,
      quota_used: 4 * GB,
    },
    cameras: ["front", "garden"],
  };
}

function makeDiscovery(overrides: Record<string, unknown> = {}) {
  return {
    auto: false,
    scanning: false,
    last: "2026-12-22T10:00:00Z",
    found: [],
    added: [],
    ...overrides,
  };
}

function makeConfig() {
  return {
    cameras: {
      cam0: {
        name: "cam0",
        enabled: true,
        detect: { enabled: true, width: 1280, height: 720, fps: 5 },
        motion: { enabled: true, threshold: 30, contour_area: 10, improve_contrast: true, frame_height: 100, mask: "" },
        record: { enabled: true, retain: { days: 7, mode: "motion" } },
        snapshots: { enabled: true, clean_copy: true, bounding_box: true, timestamp: false, quality: 70 },
        review: {
          alerts: { enabled: true, labels: ["person", "car"], required_zones: [] },
          detections: { enabled: true, required_zones: [] },
        },
        audio: { enabled: false, listen: ["bark", "speech"] },
        objects: { track: ["person"], mask: "" },
        zones: {
          driveway: { objects: ["person", "car"], color: [255, 0, 0], coordinates: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        },
        ffmpeg: { inputs: [{ path: "rtsp://127.0.0.1:8554/cam0", roles: ["record", "detect"] }] },
        live: { streams: { cam0: "cam0" } },
      },
      cam1: {
        name: "cam1",
        enabled: false,
        detect: { enabled: false, width: 640, height: 360, fps: 2 },
        motion: { enabled: true, threshold: 25, contour_area: 12, improve_contrast: false, frame_height: 80, mask: "0,0,100,0,100,100" },
        record: { enabled: false, retain: { days: 0, mode: "all" } },
        snapshots: { enabled: false, clean_copy: false },
        review: { alerts: { enabled: false, required_zones: [] }, detections: { enabled: false, required_zones: [] } },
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

async function mockSupportApi(page: Page) {
  await page.route("**/api/config", async (route) => {
    await route.fulfill({ json: makeConfig() });
  });
  await page.route("**/api/users", async (route) => {
    await route.fulfill({ json: [{ username: "admin", role: "admin" }] });
  });
  await page.route("**/api/profile", async (route) => {
    await route.fulfill({ json: { username: "admin", role: "admin" } });
  });
  await page.route("**/api/labels", async (route) => {
    await route.fulfill({ json: ["person", "car"] });
  });
  await page.route("**/api/health", async (route) => {
    await route.fulfill({ json: { status: "ok", node: "lab" } });
  });
  await page.route("**/api/version", async (route) => {
    await route.fulfill({ body: "0.16.3-aerie" });
  });
}

async function mockApi(page: Page, state: MockState) {
  await page.route("**/api/aerie/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const body = req.postData() ? req.postDataJSON() : undefined;
    if (method !== "GET") state.requests.push({ method, path, body });
    if (state.failMutations && method !== "GET") {
      await route.fulfill({ status: 403, json: { message: "Set api.token to change settings here." } });
      return;
    }
    const key = `${method} ${path}`;
    switch (key) {
      case "GET /api/aerie/settings":
        await route.fulfill({ json: state.settings });
        return;
      case "GET /api/aerie/retention":
        if (state.retentionError) {
          await route.fulfill({ status: state.retentionError.status, json: { message: state.retentionError.message } });
        } else {
          await route.fulfill({ json: state.retention });
        }
        return;
      case "POST /api/aerie/retention/preview": {
        const settings = body as { enabled?: boolean; days?: number; max_size?: number };
        const recordings = settings.days || settings.max_size ? 12 : 0;
        await route.fulfill({
          json: {
            recordings,
            bytes: recordings ? 300_000_000 : 0,
            cameras: recordings ? { front: recordings } : {},
            until: recordings ? "2026-12-10T00:00:00Z" : undefined,
          },
        });
        return;
      }
      case "PUT /api/aerie/retention":
        state.retention = { ...state.retention, settings: (body as { settings: unknown }).settings };
        await route.fulfill({ json: { success: true } });
        return;
      case "GET /api/aerie/discovery":
        await route.fulfill({ json: state.discovery });
        return;
      case "POST /api/aerie/discovery": {
        const action = (body as { action: string; on?: boolean; camera?: string }).action;
        const d = state.discovery;
        if (action === "auto") state.discovery = { ...d, auto: (body as { on: boolean }).on };
        if (action === "scan") state.discovery = { ...d, scanning: true };
        if (action === "add") {
          const camera = (body as { camera: string }).camera;
          const found = d.found.find((f: { address: string }) => f.address === camera);
          state.discovery = {
            ...d,
            found: d.found.filter((f: { address: string }) => f.address !== camera),
            added: [...d.added, { name: "cam-new", address: camera, like: found?.like ?? "front" }],
          };
        }
        if (action === "remove") {
          const camera = (body as { camera: string }).camera;
          state.discovery = { ...d, added: d.added.filter((c: { name: string }) => c.name !== camera) };
        }
        await route.fulfill({ json: { success: true } });
        return;
      }
      case "PUT /api/aerie/settings/storage":
        state.settings = {
          ...state.settings,
          storage: (body as { type: string }).type,
          kinds: state.settings.kinds.map((k: any) =>
            k.type === (body as { type: string }).type ? { ...k, ...(body as object), has: k.has } : k,
          ),
        };
        await route.fulfill({ json: { success: true } });
        return;
      case "PUT /api/aerie/settings/files":
        state.settings = { ...state.settings, files: body };
        await route.fulfill({ json: { success: true } });
        return;
      case "PUT /api/aerie/settings/extras":
        state.settings = { ...state.settings, extras: body };
        await route.fulfill({ json: { success: true } });
        return;
      case "PUT /api/aerie/settings/memory":
        state.settings = { ...state.settings, memory: body };
        await route.fulfill({ json: { success: true } });
        return;
      case "PUT /api/aerie/settings/recording":
        state.settings = { ...state.settings, recording: body, recording_mixed: false };
        await route.fulfill({ json: { success: true } });
        return;
      case "PUT /api/aerie/settings/cameras":
        await route.fulfill({ json: { success: true } });
        return;
      default:
        await route.fulfill({ status: 404, json: { message: `unmocked ${key}` } });
    }
  });
}

async function mockStatusBar(page: Page) {
  const overview = {
    node: "lab",
    mesh: false,
    settling: false,
    failure_timeout: 6,
    nodes: [
      {
        id: "lab",
        self: true,
        up: 1000,
        seen: 0,
        weight: 32,
        mem_budget: 512 * MB,
        load: { mem_used: 128 * MB, upload: 0, received: 0, sent: 0, cameras: {} },
      },
    ],
    cameras: [],
    storage: { type: "s3", name: "S3", total: 0, used: 0, recordings: 5, bytes: 100, queued: 0, failures: 0 },
    uploads: {},
    pool_version: 1,
    discovery: { auto: false, found: 0, added: 0 },
  };
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: overview }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "lab" } }));
}

function card(page: Page, title: string) {
  return page.locator(".ant-card").filter({ has: page.locator(".ant-card-head-title", { hasText: title }) });
}

function tab(page: Page, name: string) {
  return page.getByRole("tab").filter({ hasText: name });
}

async function pickOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.locator(".ant-select-item-option").filter({ hasText: option }).first().click();
}

test("Settings is reachable from the menu and loads the Storage tab", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/");

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("Changing settings needs api.token")).toBeVisible();
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await expect(page.getByText(/1,234 recordings, 1\.2 GB · 4\.0 GB of 10\.0 GB used in the account/)).toBeVisible();
  await expect(page.getByText(/^Oldest video: /)).toBeVisible();
  await expect(card(page, "File size")).toBeVisible();
  await expect(card(page, "How long video is kept")).toBeVisible();
  await expect(page.locator(".summary-card")).toBeVisible();
  for (const name of [
    "Cameras",
    "Storage",
    "Memory",
    "Features",
    "UI",
    "Enrichments",
    "Camera settings",
    "Masks & zones",
    "Motion tuner",
    "Debug",
    "Users",
    "Notifications",
    "Plus",
  ]) {
    await expect(tab(page, name)).toBeVisible();
  }
});

test("Settings deep links open a tab, survive reload and redirect /aerie/storage", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);

  await page.goto("/aerie/#/settings?tab=features");
  await expect(card(page, "Detection has its own page")).toBeVisible();
  await expect(tab(page, "Features")).toHaveAttribute("aria-selected", "true");

  await page.goto("/aerie/#/settings?tab=memory");
  await expect(card(page, "Memory for video")).toBeVisible();
  await expect(tab(page, "Memory")).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(card(page, "Memory for video")).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?tab=memory$/);

  await tab(page, "Cameras").click();
  await expect(page).toHaveURL(/#\/settings\?tab=cameras$/);
  await expect(card(page, "Find cameras")).toBeVisible();
  await page.reload();
  await expect(card(page, "Find cameras")).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?tab=cameras$/);

  await page.goto("/aerie/storage");
  await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=storage$/);
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await expect(tab(page, "Storage")).toHaveAttribute("aria-selected", "true");
});

test("Enter submits the storage and file size cards", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const backend = card(page, "Where recordings are stored");
  const bucket = backend.getByLabel("Bucket", { exact: true });
  await bucket.fill("enter-bucket");
  await bucket.press("Enter");
  await expect(backend.getByText("Saved. It works.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/storage")).toEqual([
    {
      method: "PUT",
      path: "/api/aerie/settings/storage",
      body: { type: "s3", prefix: "", endpoint: "http://127.0.0.1:9186", bucket: "enter-bucket", path_style: true },
    },
  ]);

  const files = card(page, "File size");
  const minSize = files.getByLabel("Smallest file to upload");
  await minSize.fill("16");
  await minSize.press("Enter");
  await expect(files.getByText("Saved and in use.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/files")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/files", body: { min_size: 16 * MB, max_wait: 60 } },
  ]);
});

test("Summary shows on Storage and Features, not Cameras, and follows the typed file size", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const summary = page.locator(".summary-card");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("2 cameras send 2.00 MB a second");
  await expect(summary).toContainText("8 seconds after it was recorded");

  const minSize = page.getByLabel("Smallest file to upload");
  await minSize.fill("16");
  await expect(summary).toContainText("17 seconds after it was recorded");

  await tab(page, "Features").click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator(".summary-card")).toBeVisible();
  await expect(page.locator(".summary-card")).toContainText("8 seconds after it was recorded");

  await tab(page, "Cameras").click();
  await expect(page.locator(".summary-card")).toHaveCount(0);
});

test("UI preferences persist across reloads and clear browser storage", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?page=ui");

  await expect(card(page, "General Settings")).toBeVisible();
  const autoLive = page.getByRole("switch", { name: "Automatic Live View" });
  const alertVideos = page.getByRole("switch", { name: "Play Alert Videos" });
  await expect(autoLive).toBeChecked();
  await expect(alertVideos).toBeChecked();

  await autoLive.click();
  await alertVideos.click();
  await pickOption(page, "Default Playback Rate", "2x");
  await pickOption(page, "First Weekday", "Monday");
  expect(
    await page.evaluate(() => ({
      autoLiveView: localStorage.getItem("autoLiveView"),
      alertVideos: localStorage.getItem("alertVideos"),
      playbackRate: localStorage.getItem("playbackRate"),
      weekStartsOn: localStorage.getItem("weekStartsOn"),
    })),
  ).toEqual({ autoLiveView: "false", alertVideos: "false", playbackRate: "2", weekStartsOn: "1" });

  await page.reload();
  await expect(page.getByRole("switch", { name: "Automatic Live View" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Play Alert Videos" })).not.toBeChecked();
  await expect(card(page, "General Settings").getByText("2x")).toBeVisible();
  await expect(card(page, "General Settings").getByText("Monday")).toBeVisible();

  await page.evaluate(() => {
    localStorage.setItem("front-draggable-layout", "{}");
    localStorage.setItem("streaming-settings", "{}");
  });
  await page.getByRole("button", { name: "Clear All Layouts" }).click();
  await expect(page.getByText("Cleared stored layouts (1).")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("front-draggable-layout"))).toBeNull();
  await page.getByRole("button", { name: "Clear All Streaming Settings" }).click();
  await expect(page.getByText("Cleared streaming settings for all camera groups.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("streaming-settings"))).toBeNull();
});

test("Read-only views explain API limits and sync page and camera in the URL", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await mockSupportApi(page);

  await page.goto("/aerie/#/settings?page=users");
  await expect(card(page, "User management")).toBeVisible();
  await expect(page.getByText("Aerie backend does not support editing this yet")).toBeVisible();
  await expect(page.getByRole("cell", { name: "admin" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Add user/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Save/ })).toHaveCount(0);

  await tab(page, "Camera settings").click();
  await expect(page).toHaveURL(/#\/settings\?page=camera-settings&camera=cam0$/);
  await expect(card(page, "Camera settings")).toBeVisible();
  await expect(page.getByText("Aerie backend does not support editing this yet")).toBeVisible();
  await expect(page.getByText("rtsp://127.0.0.1:8554/cam0")).toBeVisible();
  await expect(page.getByRole("switch", { name: "Enabled" })).toBeDisabled();

  await pickOption(page, "Camera", "cam1");
  await expect(page).toHaveURL(/page=camera-settings&camera=cam1/);
  await expect(page.getByText("640 × 360")).toBeVisible();
  await expect(page.getByText("rtsp://127.0.0.1:8554/cam1")).toBeVisible();

  await tab(page, "Masks & zones").click();
  await expect(page).toHaveURL(/#\/settings\?page=masks-zones&camera=cam1/);
  await expect(page.getByText("No zones are defined for this camera.")).toBeVisible();
  await expect(page.getByText("Motion Mask 1 · 3 points")).toBeVisible();

  await tab(page, "Motion tuner").click();
  await expect(page).toHaveURL(/page=motion-tuner&camera=cam1/);
  await expect(page.getByText("Threshold", { exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Motion detection" })).toBeDisabled();

  await tab(page, "Debug").click();
  await expect(page).toHaveURL(/page=debug&camera=cam1/);
  await expect(page.getByText("0.16.3-aerie")).toBeVisible();
  await expect(page.getByText("cpu1")).toBeVisible();
  await expect(page.getByText(/Live tracked objects are not available/)).toBeVisible();

  await tab(page, "Notifications").click();
  await expect(page).toHaveURL(/#\/settings\?page=notifications$/);
  await expect(card(page, "Notification Settings")).toBeVisible();
  await expect(page.getByRole("switch", { name: "Notifications" })).toBeDisabled();

  await tab(page, "Plus").click();
  await expect(page).toHaveURL(/#\/settings\?page=plus$/);
  await expect(page.getByText("Snapshot configuration")).toBeVisible();
  await expect(page.getByText("Aerie backend does not support editing this yet")).toBeVisible();

  await tab(page, "Enrichments").click();
  await expect(page).toHaveURL(/#\/settings\?page=enrichments$/);
  await expect(card(page, "Enrichments Settings")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Semantic Search" })).toBeVisible();

  await page.goto("/aerie/#/settings?page=camera-settings&camera=cam1");
  await expect(card(page, "Camera settings")).toBeVisible();
  await expect(page.getByText("640 × 360")).toBeVisible();
});

test("Read-only views show configuration errors without faking data", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.route("**/api/config", async (route) => {
    await route.fulfill({ status: 501, json: { message: "Aerie does not support this yet" } });
  });
  await page.goto("/aerie/#/settings?page=camera-settings");
  await expect(page.getByText("The configuration cannot be read")).toBeVisible();
  await expect(page.getByText("Aerie does not support this yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("Storage switches backend fields and confirms a storage change", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const backend = card(page, "Where recordings are stored");
  await expect(backend.getByLabel("Address", { exact: true })).toHaveValue("http://127.0.0.1:9186");
  await expect(backend.getByLabel("Bucket", { exact: true })).toHaveValue("aerie");
  await expect(backend.getByLabel("Access key")).toHaveAttribute("placeholder", "Saved, leave empty to keep");

  await pickOption(page, "Storage", "Google Drive");
  await expect(backend.getByLabel("Client ID", { exact: true })).toHaveValue("gid");
  await expect(backend.getByLabel("Client secret")).toHaveAttribute("placeholder", "Saved, leave empty to keep");
  await expect(backend.getByLabel("Address", { exact: true })).toHaveCount(0);

  await pickOption(page, "Storage", "WebDAV (Nextcloud, NAS…)");
  await expect(backend.getByText("Aerie can store video here, but not play it back or delete it yet.")).toBeVisible();

  await pickOption(page, "Storage", "Memory only, keep nothing");
  await expect(backend.getByText("Only the last moments of video exist, in memory. Nothing can be played back later.")).toBeVisible();
  await backend.getByRole("button", { name: "Test and save" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Change where video is stored?")).toBeVisible();
  await expect(dialog.getByText(/New video goes to Memory only, keep nothing\./)).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/storage")).toHaveLength(0);

  await dialog.getByRole("button", { name: "Change storage" }).click();
  await expect(backend.getByText("Saved. It works.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/storage")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/storage", body: { type: "discard", prefix: "" } },
  ]);
});

test("Storage previews retention and confirms permanent deletion", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const retention = card(page, "How long video is kept");
  const effect = retention.locator(".effect-box");
  await expect(effect).toContainText("Deletion is off. With it on, 12 recordings (300 MB), up to");
  await expect(effect).not.toHaveClass(/deletes/);

  await retention.getByRole("switch", { name: "Delete old video automatically" }).click();
  await expect(effect).toContainText("12 recordings (300 MB), up to");
  await expect(effect).toContainText("would be deleted now.");
  await expect(effect).toHaveClass(/deletes/);
  await expect(effect).not.toContainText("Deletion is off");

  await retention.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Delete old video permanently?")).toBeVisible();
  await expect(dialog.getByText(/will be deleted within about five minutes\./)).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/retention")).toHaveLength(0);

  await dialog.getByRole("button", { name: "Turn on deletion" }).click();
  await expect(retention.getByText("Saved. Old video is deleted within about five minutes.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/retention")).toEqual([
    {
      method: "PUT",
      path: "/api/aerie/retention",
      body: {
        settings: { enabled: true, days: 30, max_size: 0, min_free: 0, quiet_days: 0, camera_days: {} },
        confirmed: true,
      },
    },
  ]);
});

test("Storage shows the unmanaged note when retention is unsupported", async ({ page }) => {
  const state: MockState = {
    settings: makeSettings(),
    retentionError: { status: 501, message: "Aerie can only delete recordings from Google Drive, S3 and local disks." },
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const retention = card(page, "How long video is kept");
  await expect(retention.getByText("Aerie can only delete recordings from Google Drive, S3 and local disks.")).toBeVisible();
  await expect(page.getByLabel("Keep video for", { exact: true })).toHaveCount(0);
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await expect(card(page, "File size")).toBeVisible();
});

test("Memory validates and saves memory, recording and per-camera settings", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");
  await tab(page, "Memory").click();

  const summary = page.locator(".summary-card");
  await expect(summary.getByText("What these settings add up to")).toBeVisible();
  await expect(summary.getByText(/2 cameras send 2\.00 MB a second/)).toBeVisible();

  const memory = card(page, "Memory for video");
  await expect(memory.getByText(/128 MB of 512 MB in use/)).toBeVisible();
  const min = memory.getByLabel("Always allow", { exact: true });
  await min.fill("8");
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(memory.getByText("Always allow must be a whole number of at least 16 MB.")).toBeVisible();

  await min.fill("32");
  await memory.getByLabel("Share of free memory", { exact: true }).fill("60");
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(memory.getByText("Saved and in use.")).toBeVisible();

  const recordings = card(page, "Recordings");
  await expect(recordings.getByText("Cameras have different settings now. Saving gives all of them these.")).toBeVisible();
  await recordings.getByLabel("Length of one recording", { exact: true }).fill("10");
  await recordings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(recordings.getByText("Saved. The cameras are reconnecting.")).toBeVisible();

  const cameras = card(page, "Memory for each camera");
  await cameras.getByRole("button", { name: "Save", exact: true }).click();
  await expect(cameras.getByText("Nothing changed.")).toBeVisible();
  await cameras.getByLabel("Seconds to keep for front").fill("200");
  await cameras.getByRole("button", { name: "Save", exact: true }).click();
  await expect(cameras.getByText("Saved.", { exact: true })).toBeVisible();

  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/memory")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/memory", body: { min: 32 * MB, max: 256 * MB, percent: 60, chunk: 1024 * 1024 } },
  ]);
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/recording")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/recording", body: { segment: 10, hot_window: 120 } },
  ]);
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/cameras")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/cameras", body: [{ name: "front", hot_window: 200, max_pending: 0 }] },
  ]);
});

test("Features shows a read-only detection summary and links to the Detection page", async ({ page }) => {
  const state: MockState = {
    settings: makeSettings({
      extras: {
        enabled: false,
        motion: false,
        detection: true,
        events: false,
        types: { motion: false, person: false, car: true },
        cameras: { front: false, garden: true },
      },
    }),
    retention: makeRetention(),
    requests: [],
  };
  await mockApi(page, state);
  await page.route("**/api/labels", (route) => route.fulfill({ json: ["person", "car"] }));
  await page.route("**/api/events**", (route) => route.fulfill({ json: [], headers: { "X-Total-Count": "0" } }));
  await page.goto("/aerie/#/settings");
  await tab(page, "Features").click();

  const features = card(page, "Detection has its own page");
  await expect(features).toBeVisible();
  await expect(features.getByText(/Detection switches moved to a dedicated control center/)).toBeVisible();
  const summary = features.getByRole("list", { name: "Detection status summary" });
  await expect(summary.getByRole("listitem").filter({ hasText: "Detection" }).first()).toContainText("Off");
  await expect(summary.getByRole("listitem").filter({ hasText: "Motion" }).first()).toContainText("Off");
  await expect(summary.getByRole("listitem").filter({ hasText: "Follow what moves" })).toContainText("On");
  await expect(summary.getByRole("listitem").filter({ hasText: "Keep events" })).toContainText("Off");
  await expect(summary.getByRole("listitem").filter({ hasText: "Detection types" })).toContainText("1 enabled type");
  await expect(summary.getByRole("listitem").filter({ hasText: "Cameras" })).toContainText("2 cameras · 1 off");
  await expect(features.getByRole("switch")).toHaveCount(0);
  await expect(features.getByRole("button", { name: /Save/ })).toHaveCount(0);
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/extras")).toEqual([]);
  await expect(page.locator(".summary-card")).toContainText("What these settings add up to");

  const open = features.getByRole("link", { name: /Open Detection page/ });
  await expect(open).toHaveAttribute("href", "#/detection");
  await open.click();
  await expect(page).toHaveURL(/#\/detection$/);
  await expect(page.getByRole("heading", { level: 1, name: "Detection" })).toBeVisible();
  await expect(page).toHaveTitle("Detection - Aerie");
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/extras")).toEqual([]);
});

test("Cameras tab adds, removes and scans, and shows the API token error", async ({ page }) => {
  const state: MockState = {
    settings: makeSettings(),
    retention: makeRetention(),
    discovery: makeDiscovery({
      found: [
        { address: "192.168.1.50:554", like: "front" },
        { address: "192.168.1.51:554", like: "front", problem: "no video" },
      ],
      added: [{ name: "cam-old", address: "10.0.0.9:554", like: "front" }],
    }),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");
  await tab(page, "Cameras").click();

  const find = card(page, "Find cameras");
  const feedback = page.locator(".settings-feedback");
  await expect(find.getByText(/Last searched at .* 2 found\./)).toBeVisible();
  const found = card(page, "Found, not added");
  await expect(found.getByText("192.168.1.50:554")).toBeVisible();
  await expect(found.getByText("Looks like front")).toBeVisible();
  await expect(found.getByText("No video")).toBeVisible();
  await expect(found.getByRole("button", { name: /Add/ })).toHaveCount(1);

  const added = card(page, "Added by searching");
  await expect(added.getByText("Removing one keeps its recordings, and it is not added again.")).toBeVisible();
  await expect(added.getByText("10.0.0.9:554 · set up like front")).toBeVisible();

  await find.getByRole("switch", { name: "Add new cameras automatically" }).click();
  await expect(feedback.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(find.getByRole("switch", { name: "Add new cameras automatically" })).toBeChecked();

  await found.getByRole("button", { name: /Add/ }).click();
  await expect(feedback.getByText("Added.", { exact: true })).toBeVisible();
  await expect(added.getByText("cam-new")).toBeVisible();

  const oldRow = added.locator(".discovery-row").filter({ hasText: "cam-old" });
  await oldRow.getByRole("button", { name: /Remove/ }).click();
  await expect(feedback.getByText("Removed.", { exact: true })).toBeVisible();
  await expect(added.getByText("cam-old")).toHaveCount(0);

  await find.getByRole("button", { name: /Search now/ }).click();
  await expect(find.getByText("Searching your network…")).toBeVisible();
  await expect(find.getByRole("button", { name: /Search now/ })).toBeDisabled();

  expect(state.requests.filter((r) => r.path === "/api/aerie/discovery")).toEqual([
    { method: "POST", path: "/api/aerie/discovery", body: { action: "auto", on: true } },
    { method: "POST", path: "/api/aerie/discovery", body: { action: "add", camera: "192.168.1.50:554" } },
    { method: "POST", path: "/api/aerie/discovery", body: { action: "remove", camera: "cam-old" } },
    { method: "POST", path: "/api/aerie/discovery", body: { action: "scan" } },
  ]);

  // A refused change shows the server's API token message.
  const refused: MockState = {
    settings: makeSettings(),
    retention: makeRetention(),
    discovery: makeDiscovery(),
    failMutations: true,
    requests: [],
  };
  await page.unroute("**/api/aerie/**");
  await mockApi(page, refused);
  await page.reload();
  await tab(page, "Cameras").click();
  await page.getByRole("button", { name: /Search now/ }).click();
  await expect(feedback.getByText("Set api.token to change settings here.")).toBeVisible();
});

test("in-app navigation while on Settings keeps the URL, panel and tab in sync", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await mockStatusBar(page);

  await page.goto("/aerie/#/settings?tab=memory");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
  const bar = page.getByRole("status", { name: "System status" });

  // StatusBar Storage link uses React Router pushState: the visible panel follows.
  await bar.locator("a").nth(0).click();
  await expect(page).toHaveURL(/#\/settings\?tab=storage$/);
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
  await expect(tab(page, "Storage")).toHaveAttribute("aria-selected", "true");
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await page.reload();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");

  // A same-view link keeps the Memory panel selected.
  await tab(page, "Memory").click();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
  await bar.locator("a").nth(1).click();
  await expect(page).toHaveURL(/#\/settings\?tab=memory$/);
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
  await expect(tab(page, "Memory")).toHaveAttribute("aria-selected", "true");

  // Rail Settings from Features goes to /settings: the panel changes to Storage and reload agrees.
  await page.goto("/aerie/#/settings?tab=features");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-features");
  await page.locator("#app-nav-rail").getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
  await expect(tab(page, "Storage")).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
});

test("in-app StatusBar navigation respects unsaved Settings drafts", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await mockStatusBar(page);
  await page.goto("/aerie/#/settings");

  const minSize = page.getByLabel("Smallest file to upload");
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await minSize.fill("16");

  const memoryLink = page.getByRole("status", { name: "System status" }).locator("a").nth(1);
  await memoryLink.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(minSize).toHaveValue("16");

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(minSize).toHaveValue("16");
  await expect(page).toHaveURL(/#\/settings$/);

  await memoryLink.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(/#\/settings\?tab=memory$/);
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
  await expect(tab(page, "Memory")).toHaveAttribute("aria-selected", "true");
  await expect(card(page, "Memory for video")).toBeVisible();
});

test("standalone storage response with cameras null does not crash Settings after a save", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: { ...makeRetention(), cameras: null }, requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  await expect(card(page, "How long video is kept")).toBeVisible();
  await expect(page.getByText("No cameras are configured.")).toBeVisible();
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);

  const backend = card(page, "Where recordings are stored");
  await backend.getByRole("button", { name: "Test and save" }).click();
  await expect(backend.getByText("Saved. It works.")).toBeVisible();
  await expect(page.getByText("You have unsaved changes.")).toBeHidden();
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await expect(card(page, "How long video is kept")).toBeVisible();
  await expect(page.getByText("No cameras are configured.")).toBeVisible();
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
});

test("Settings 401 redirects once to login with next preserving the deep link", async ({ page }) => {
  let loginLoads = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/health") return route.fulfill({ json: { status: "ok", node: "lab" } });
    await route.fulfill({ status: 401, json: { message: "unauthorized" } });
  });
  await page.route("**/login**", async (route) => {
    loginLoads += 1;
    await route.fulfill({ contentType: "text/html", body: "<html><body>sign in stub</body></html>" });
  });
  await page.goto("/aerie/#/settings?tab=memory");

  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/aerie/#/settings?tab=memory");
  expect(loginLoads).toBe(1);
});

test("saving a storage card keeps sibling file-size and retention drafts and their dirty guard", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const backend = card(page, "Where recordings are stored");
  await backend.getByLabel("Bucket", { exact: true }).fill("draft-bucket");
  const minSize = page.getByLabel("Smallest file to upload");
  await minSize.fill("16");
  const days = page.getByLabel("Keep video for");
  await days.fill("45");

  await backend.getByRole("button", { name: "Test and save" }).click();
  await expect(backend.getByText("Saved. It works.")).toBeVisible();
  await expect(backend.getByLabel("Bucket", { exact: true })).toHaveValue("draft-bucket");
  await expect(minSize).toHaveValue("16");
  await expect(days).toHaveValue("45");

  await tab(page, "Features").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
  await expect(minSize).toHaveValue("16");
  await expect(days).toHaveValue("45");
  await page.getByRole("button", { name: "Cancel" }).click();

  const files = card(page, "File size");
  await files.getByRole("button", { name: "Save", exact: true }).click();
  await expect(files.getByText("Saved and in use.")).toBeVisible();
  await expect(minSize).toHaveValue("16");

  const retention = card(page, "How long video is kept");
  await retention.getByRole("button", { name: "Save", exact: true }).click();
  await expect(retention.getByText("Saved. Nothing will be deleted.")).toBeVisible();
  await expect(days).toHaveValue("45");

  await tab(page, "Features").click();
  await expect(card(page, "Detection has its own page")).toBeVisible();
  await expect(page.getByText("You have unsaved changes.")).toBeHidden();
});

test("saving the memory card keeps an unsaved recording draft", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=memory");

  const hot = page.getByLabel("Keep in memory for");
  await hot.fill("300");
  const percent = page.getByLabel("Share of free memory");
  await percent.fill("60");
  const memory = card(page, "Memory for video");
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  await expect(memory.getByText("Saved and in use.")).toBeVisible();
  await expect(hot).toHaveValue("300");

  await tab(page, "Features").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  const recordings = card(page, "Recordings");
  await recordings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(recordings.getByText("Saved. The cameras are reconnecting.")).toBeVisible();
  await expect(hot).toHaveValue("300");

  await tab(page, "Features").click();
  await expect(card(page, "Detection has its own page")).toBeVisible();
  await expect(page.getByText("You have unsaved changes.")).toBeHidden();
});

test("section fragments open the matching Settings tab and normalise the URL", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);

  const cases = [
    ["/aerie/#memory", "settings-panel-memory", "Memory", /#\/settings\?tab=memory$/],
    ["/aerie/#features", "settings-panel-features", "Features", /#\/settings\?tab=features$/],
    ["/aerie/#cameras", "settings-panel-cameras", "Cameras", /#\/settings\?tab=cameras$/],
    ["/aerie/#storage", "settings-panel-storage", "Storage", /#\/settings\?tab=storage$/],
    ["/aerie/#/settings#memory", "settings-panel-memory", "Memory", /#\/settings\?tab=memory$/],
  ] as const;
  for (const [url, panelId, label, expected] of cases) {
    await page.goto(url);
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", panelId);
    await expect(tab(page, label)).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(expected);
  }
  await page.reload();
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
});

test("standalone read-only views explain missing nvr.config and Users/Debug show node facts", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await mockSupportApi(page);
  await page.route("**/api/config", (route) =>
    route.fulfill({
      status: 404,
      json: { message: "This node has no nvr.config, so there is no camera configuration to read." },
    }),
  );

  await page.goto("/aerie/#/settings?page=enrichments");
  await expect(page.getByText("Configuration is not available on this node")).toBeVisible();
  await expect(page.getByText(/This node has no nvr\.config, so there is no camera configuration/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByText(/404 page not found|Not Found/)).toHaveCount(0);

  await tab(page, "Debug").click();
  await expect(card(page, "Debug")).toBeVisible();
  await expect(page.getByText("0.16.3-aerie")).toBeVisible();
  await expect(page.getByText("ok · lab")).toBeVisible();
  await expect(page.getByText("Configuration is not available on this node")).toBeVisible();
  await expect(page.getByText(/Camera debug values are not available without nvr\.config/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByText(/404 page not found|Not Found/)).toHaveCount(0);

  await tab(page, "Users").click();
  await expect(card(page, "User management")).toBeVisible();
  await expect(page.getByRole("cell", { name: "admin" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test.describe("Safari playback rate", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  });

  test("UI offers only supported rates and shows a stored 8x default clamped to 2x", async ({ page }) => {
    const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
    await mockApi(page, state);
    await page.addInitScript(() => localStorage.setItem("playbackRate", "8"));
    await page.goto("/aerie/#/settings?page=ui");

    const general = card(page, "General Settings");
    await expect(general.getByTitle("2x")).toBeVisible();
    await page.getByRole("combobox", { name: "Default Playback Rate" }).click();
    const options = page.locator(".ant-select-item-option");
    await expect(options).toHaveCount(3);
    await expect(options).toHaveText(["0.5x", "1x", "2x"]);
    await page.locator(".ant-select-item-option-content").filter({ hasText: /^0\.5x$/ }).click();
    expect(await page.evaluate(() => localStorage.getItem("playbackRate"))).toBe("0.5");
    await expect(general.getByTitle("0.5x")).toBeVisible();
  });
});

test("read-only config reload failures are shown with Try again and marked stale", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await mockSupportApi(page);
  let failConfig = false;
  let configModel = "jinav1";
  await page.route("**/api/config", (route) => {
    if (failConfig) return route.fulfill({ status: 500, json: { message: "config service is down" } });
    return route.fulfill({
      json: { ...makeConfig(), semantic_search: { enabled: false, model: configModel, model_size: "small" } },
    });
  });

  await page.goto("/aerie/#/settings?page=enrichments");
  await expect(page.getByText("jinav1")).toBeVisible();
  await expect(page.getByText("The configuration cannot be read")).toHaveCount(0);

  failConfig = true;
  await tab(page, "Storage").click();
  await expect(card(page, "Where recordings are stored")).toBeVisible();
  await tab(page, "Enrichments").click();
  await expect(page.getByText("The configuration cannot be read")).toBeVisible();
  await expect(page.getByText(/config service is down\. Showing the last loaded values\./)).toBeVisible();
  await expect(page.getByText("jinav1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  failConfig = false;
  configModel = "jinav2";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The configuration cannot be read")).toHaveCount(0);
  await expect(page.getByText("jinav2")).toBeVisible();

  await page.goto("/aerie/#/settings?page=debug&camera=cam0");
  await expect(page.getByText("cpu1")).toBeVisible();
  failConfig = true;
  await card(page, "Debug").getByRole("button", { name: "Reload" }).click();
  await expect(page.getByText("The configuration cannot be read")).toBeVisible();
  await expect(page.getByText(/config service is down\. Showing the last loaded values\./)).toBeVisible();
  await expect(page.getByText("cpu1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("per-camera Limit accepts 1 MB when the smallest file is empty and rejects under twice the file", async ({ page }) => {
  const state: MockState = {
    settings: makeSettings({ files: { min_size: 0, max_wait: 60 } }),
    retention: makeRetention(),
    discovery: makeDiscovery(),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=memory");

  const cameras = card(page, "Memory for each camera");
  await expect(cameras.getByText(/At least 1 MB and twice the smallest file \(1 MB now\)/)).toBeVisible();
  await cameras.getByLabel("Seconds to keep for front").fill("1");
  await cameras.getByLabel("Limit in MB for front").fill("2");
  await cameras.getByRole("button", { name: "Save", exact: true }).click();
  await expect(cameras.getByText("Saved.", { exact: true })).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/cameras")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/cameras", body: [{ name: "front", hot_window: 1, max_pending: 2 * MB }] },
  ]);
});

test("per-camera Limit below twice the saved smallest file is caught with the matching bound", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=memory");

  const cameras = card(page, "Memory for each camera");
  await expect(cameras.getByText(/At least 1 MB and twice the smallest file \(16 MB now\)/)).toBeVisible();
  await cameras.getByLabel("Limit in MB for front").fill("10");
  await cameras.getByRole("button", { name: "Save", exact: true }).click();
  await expect(cameras.getByText("Limit in MB for front must be a whole number of at least 16, or empty.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/cameras")).toHaveLength(0);
});

test("Settings tabs use roving tabindex, valid aria-controls and arrow/Home/End keys", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), discovery: makeDiscovery(), requests: [] };
  await mockApi(page, state);
  await mockSupportApi(page);
  await page.goto("/aerie/#/settings");
  await expect(card(page, "Where recordings are stored")).toBeVisible();

  const tabsInfo = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).map((el) => {
      const controls = el.getAttribute("aria-controls");
      return {
        id: el.id,
        selected: el.getAttribute("aria-selected"),
        tabIndex: el.getAttribute("tabindex"),
        controls,
        controlsExists: controls ? !!document.getElementById(controls) : null,
      };
    }),
  );
  expect(tabsInfo).toHaveLength(13);
  for (const info of tabsInfo) {
    if (info.selected === "true") {
      expect(info.tabIndex).toBe("0");
      expect(info.controls).toBe("settings-panel-storage");
      expect(info.controlsExists).toBe(true);
    } else {
      expect(info.tabIndex).toBe("-1");
      expect(info.controls).toBeNull();
      expect(info.controlsExists).toBeNull();
    }
  }

  await tab(page, "Storage").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
  await expect(tab(page, "Memory")).toBeFocused();
  await expect(tab(page, "Memory")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#\/settings\?tab=memory$/);

  await page.keyboard.press("End");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-plus");
  await expect(tab(page, "Plus")).toBeFocused();

  await page.keyboard.press("Home");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-cameras");
  await expect(tab(page, "Cameras")).toBeFocused();

  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-plus");
  await expect(tab(page, "Plus")).toBeFocused();
});

test("singular and plural copy in the Settings summary and storage usage", async ({ page }) => {
  const base = makeRetention();
  const retention = {
    ...base,
    cameras: ["front"],
    storage: {
      ...base.storage,
      recordings: 1,
      bytes: 1_000_000,
      cameras: { front: { recordings: 1, bytes: 1_000_000 } },
    },
  };
  const state: MockState = {
    settings: makeSettings({ cameras: [makeSettings().cameras[0]] }),
    retention,
    discovery: makeDiscovery(),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");

  const summary = page.locator(".summary-card");
  await expect(summary).toContainText("1 camera sends 2.00 MB a second");
  await expect(summary).not.toContainText("1 cameras");
  const backend = card(page, "Where recordings are stored");
  await expect(backend).toContainText("1 recording, 1 MB");
  await expect(backend).not.toContainText("1 recordings");
});

test("unknown ?camera= is explained and canonicalised to the camera on screen", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await mockSupportApi(page);
  await page.goto("/aerie/#/settings?page=camera-settings&camera=ghost");

  await expect(page.getByText("Camera ghost was not found")).toBeVisible();
  await expect(page.getByText("Showing cam0 instead.")).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\?page=camera-settings&camera=cam0$/);
  await expect(card(page, "Camera settings")).toBeVisible();
  await expect(page.locator(".settings-scope-bar")).toContainText("cam0");
  await expect(page.getByText("rtsp://127.0.0.1:8554/cam0")).toBeVisible();
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the menu opens Settings and the Storage tab fits a phone", async ({ page }) => {
    const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
    await mockApi(page, state);
    await emptyCamerasAsArrays(page);
    await page.goto("/aerie/");

    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(card(page, "Where recordings are stored")).toBeVisible();
    await expect(card(page, "How long video is kept")).toBeVisible();
    await expect(page.getByLabel("Smallest file to upload")).toHaveAttribute("inputmode", "numeric");
    await expect(page.getByLabel("But wait at most")).toHaveAttribute("inputmode", "numeric");
    await expect(page.getByLabel("Keep video for", { exact: true })).toHaveAttribute("inputmode", "numeric");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
      .toBe(true);

    await tab(page, "Memory").click();
    await expect(page.getByText("What these settings add up to")).toBeVisible();
    await expect(page.getByLabel("Always allow", { exact: true })).toHaveAttribute("inputmode", "numeric");
  });
});
