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
        state.settings = { ...state.settings, storage: (body as { type: string }).type };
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
  for (const name of ["Cameras", "Storage", "Memory", "Features"]) {
    await expect(tab(page, name)).toBeVisible();
  }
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

test("Features warns when motion is turned off and saves the switches", async ({ page }) => {
  const state: MockState = { settings: makeSettings(), retention: makeRetention(), requests: [] };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings");
  await tab(page, "Features").click();

  const features = card(page, "Work that can be switched off");
  await expect(features.getByText("Work that can be switched off")).toBeVisible();
  await features.getByRole("switch", { name: "Analyse video for motion" }).click();
  await expect(features.getByText("Cameras reconnect without motion analysis.")).toBeVisible();

  await features.getByRole("button", { name: "Save", exact: true }).click();
  await expect(features.getByText("Saved. Cameras reconnect without motion analysis.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/extras")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/extras", body: { motion: false, detection: true, events: true } },
  ]);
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
  await expect(find.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(find.getByRole("switch", { name: "Add new cameras automatically" })).toBeChecked();

  await found.getByRole("button", { name: /Add/ }).click();
  await expect(find.getByText("Added.", { exact: true })).toBeVisible();
  await expect(added.getByText("cam-new")).toBeVisible();

  const oldRow = added.locator(".discovery-row").filter({ hasText: "cam-old" });
  await oldRow.getByRole("button", { name: /Remove/ }).click();
  await expect(find.getByText("Removed.", { exact: true })).toBeVisible();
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
  await expect(card(page, "Find cameras").getByText("Set api.token to change settings here.")).toBeVisible();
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
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
      .toBe(true);

    await tab(page, "Memory").click();
    await expect(page.getByText("What these settings add up to")).toBeVisible();
  });
});
