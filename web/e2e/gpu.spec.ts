// The Graphics card card on Settings > Features: the API is mocked so the
// status, the saved choices and the fallback reason can be checked exactly.
import { expect, test, type Page } from "@playwright/test";

type SavedRequest = { method: string; path: string; body: unknown };

type State = {
  gpu: any;
  after?: any;
  fail?: boolean;
  requests: SavedRequest[];
};

function gpuStatus(overrides: Record<string, unknown> = {}) {
  return {
    mode: "off",
    checking: false,
    device: "CPU",
    active: false,
    encodes: false,
    own: {},
    choices: {},
    all_cameras: ["front", "garden"],
    cameras: [],
    fallbacks: [],
    ...overrides,
  };
}

function makeSettings() {
  return {
    storage: "discard",
    kinds: [{ type: "discard", prefix: "" }],
    disks: [],
    memory: { min: 64 << 20, max: 256 << 20, percent: 50, chunk: 1 << 20 },
    recording: { segment: 5, hot_window: 120 },
    recording_mixed: true,
    cameras: [
      { name: "front", hot_window: 120, max_pending: 0, here: true, memory: 0, pending: 0, segments: 0, pending_segments: 0 },
      { name: "garden", hot_window: 120, max_pending: 0, here: true, memory: 0, pending: 0, segments: 0, pending_segments: 0 },
    ],
    files: { min_size: 8 << 20, max_wait: 60 },
    limits: { max_rate: 0, concurrency: 4 },
    system: { total: 8 << 30, available: 4 << 30, budget: 512 << 20, used: 128 << 20, rate: 0 },
    persistent: true,
    mesh: false,
    extras: { motion: true, detection: true, events: true },
  };
}

async function mockApi(page: Page, state: State) {
  await page.route("**/api/aerie/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const body = req.postData() ? req.postDataJSON() : undefined;
    if (method !== "GET") state.requests.push({ method, path, body });
    switch (`${method} ${path}`) {
      case "GET /api/aerie/settings":
        await route.fulfill({ json: makeSettings() });
        return;
      case "GET /api/aerie/gpu":
        await route.fulfill({ json: state.gpu });
        return;
      case "PUT /api/aerie/settings/gpu":
        if (state.fail) {
          await route.fulfill({ status: 403, json: { message: "Set api.token to change settings here." } });
          return;
        }
        if (state.after) state.gpu = state.after;
        await route.fulfill({ json: { success: true } });
        return;
      case "GET /api/aerie/retention":
        await route.fulfill({ json: { settings: { enabled: false, days: 30 }, storage: {}, cameras: [] } });
        return;
      case "GET /api/aerie/discovery":
        await route.fulfill({ json: { auto: false, scanning: false, found: [], added: [] } });
        return;
      default:
        await route.fulfill({ status: 404, json: { message: `unmocked ${method} ${path}` } });
    }
  });
}

function gpuCard(page: Page) {
  return page.locator(".ant-card").filter({ has: page.locator(".ant-card-head-title", { hasText: "Graphics card" }) });
}

async function pickMode(page: Page, option: string) {
  await page.getByRole("combobox", { name: "Default for all cameras", exact: true }).click();
  await page.locator(".ant-select-item-option").filter({ hasText: option }).first().click();
}

test("Features shows what the graphics card is doing", async ({ page }) => {
  const state: State = {
    gpu: gpuStatus({
      mode: "nvidia",
      active: true,
      encodes: true,
      device: "NVIDIA (CUDA)",
      choices: { nvidia: { device: "NVIDIA (CUDA)", active: true, encodes: true } },
      cameras: ["front", "garden"],
    }),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=features");

  const card = gpuCard(page);
  await expect(card).toBeVisible();
  await expect(card.getByText("NVIDIA (CUDA)")).toHaveCount(2);
  await expect(card.getByText("GPU", { exact: true })).toHaveCount(2);
});

test("choosing NVIDIA and Apply sends the mode and says it is in use", async ({ page }) => {
  const state: State = {
    gpu: gpuStatus(),
    after: gpuStatus({
      mode: "nvidia",
      active: true,
      encodes: true,
      device: "NVIDIA (CUDA)",
      choices: { nvidia: { device: "NVIDIA (CUDA)", active: true, encodes: true } },
    }),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=features");

  const card = gpuCard(page);
  await expect(card.getByText("Off (CPU)").first()).toBeVisible();
  await pickMode(page, "NVIDIA");
  await card.getByRole("button", { name: "Apply" }).click();

  await expect(card.getByText("Saved and in use.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/gpu")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/gpu", body: { mode: "nvidia", cameras: {} } },
  ]);
});

test("Features shows why the card fell back to the CPU", async ({ page }) => {
  const state: State = {
    gpu: gpuStatus(),
    after: gpuStatus({
      mode: "nvidia",
      choices: { nvidia: { device: "CPU", active: false, reason: "NVIDIA driver is not visible", encodes: false } },
    }),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=features");

  const card = gpuCard(page);
  await pickMode(page, "NVIDIA");
  await card.getByRole("button", { name: "Apply" }).click();

  await expect(card.getByText("NVIDIA cannot be used: NVIDIA driver is not visible")).toBeVisible();
  await expect(card.getByText("Saved, but a graphics card cannot be used, so the CPU does its work.")).toBeVisible();
});

test("choosing one camera's card sends only that camera", async ({ page }) => {
  const state: State = {
    gpu: gpuStatus(),
    after: gpuStatus({
      own: { front: "nvidia" },
      choices: { nvidia: { device: "NVIDIA (CUDA)", active: true, encodes: true } },
    }),
    requests: [],
  };
  await mockApi(page, state);
  await page.goto("/aerie/#/settings?tab=features");

  const card = gpuCard(page);
  await page.getByRole("combobox", { name: "Decode front on", exact: true }).click();
  await page.locator(".ant-select-item-option").filter({ hasText: "NVIDIA" }).first().click();
  await card.getByRole("button", { name: "Apply" }).click();

  await expect(card.getByText("Saved and in use.")).toBeVisible();
  expect(state.requests.filter((r) => r.path === "/api/aerie/settings/gpu")).toEqual([
    { method: "PUT", path: "/api/aerie/settings/gpu", body: { mode: "off", cameras: { front: "nvidia" } } },
  ]);
});
