// Detection page end to end: nav entry, live activity, draft switches, the
// master-off state, reset/save payload, honest error/empty states, keyboard
// use and responsive layout. The API is mocked per test.
import { expect, test, type Page } from "@playwright/test";

type E2EEvent = {
  id: string;
  camera: string;
  label: string;
  start_time: number;
  end_time: number | null;
  score: number;
  top_score: number;
  stationary: boolean;
  box: number[];
  zones: string[];
  entered_zones: string[];
  has_clip: boolean;
  has_snapshot: boolean;
};

type SummaryGroup = { camera: string; label: string; day: string; count: number };

type State = {
  settings: any;
  settingsStatus: number;
  settingsMessage: string;
  labels: string[];
  labelsStatus: number;
  events: E2EEvent[];
  eventsStatus: number;
  eventsMessage: string;
  total: number;
  summary: SummaryGroup[];
  summaryStatus: number;
  overviewCameras: { name: string; motion: boolean }[];
  people: {
    enabled: boolean;
    cameras: Record<string, { count: number; people: { id: string; name: string; known: boolean; last_seen: number; thumbnail_url: string }[] }>;
    groups: Record<string, { cameras: string[]; count: number; people: { id: string; name: string; known: boolean; last_seen: number; thumbnail_url: string }[] }>;
  };
  peopleStatus: number;
  peopleMessage: string;
  requests: { method: string; path: string; body?: any }[];
};

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xq8WAAAAAElFTkSuQmCC",
  "base64",
);

function localDay(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function makeState(overrides: Partial<State> = {}): State {
  const now = Date.now();
  const sec = now / 1000;
  const today = localDay(now);
  const events: E2EEvent[] = [
    {
      id: "e1",
      camera: "front_yard",
      label: "person",
      start_time: sec - 30,
      end_time: null,
      score: 0.92,
      top_score: 0.95,
      stationary: false,
      box: [20, 30, 120, 160],
      zones: [],
      entered_zones: [],
      has_clip: true,
      has_snapshot: true,
    },
    {
      id: "e2",
      camera: "drive",
      label: "motion",
      start_time: sec - 125,
      end_time: sec - 100,
      score: 0.71,
      top_score: 0.74,
      stationary: false,
      box: [40, 40, 140, 140],
      zones: [],
      entered_zones: [],
      has_clip: false,
      has_snapshot: true,
    },
  ];
  return {
    settings: {
      extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: {} },
      cameras: [{ name: "front_yard" }, { name: "drive" }],
      persistent: true,
    },
    settingsStatus: 200,
    settingsMessage: "settings down",
    labels: ["person", "car"],
    labelsStatus: 200,
    events,
    eventsStatus: 200,
    eventsMessage: "events backend down",
    total: 12,
    summary: [
      { camera: "front_yard", label: "person", day: today, count: 4 },
      { camera: "drive", label: "motion", day: today, count: 2 },
      { camera: "drive", label: "motion", day: "2026-12-21", count: 3 },
    ],
    summaryStatus: 200,
    overviewCameras: [
      { name: "front_yard", motion: true },
      { name: "drive", motion: false },
    ],
    people: { enabled: false, cameras: {}, groups: {} },
    peopleStatus: 200,
    peopleMessage: "people backend down",
    requests: [],
    ...overrides,
  };
}

function overviewBody(state: State) {
  return {
    node: "lab",
    mesh: false,
    settling: false,
    failure_timeout: 6,
    nodes: [],
    cameras: (state.settings.cameras ?? []).map((cam: { name: string }, i: number) => ({
      name: cam.name,
      owner: "lab",
      active: "lab",
      rate: 120_000,
      motion: state.overviewCameras.find((c) => c.name === cam.name)?.motion ?? false,
      fps: 2,
      on: true,
      upload: true,
    })),
    storage: {
      type: "s3",
      name: "S3 storage",
      total: 1e12,
      used: 2e9,
      recordings: 14,
      bytes: 2e9,
      queued: 0,
      failures: 0,
    },
    uploads: {},
    pool_version: 1,
    discovery: { auto: false, found: 0, added: 0 },
  };
}

async function mockApi(page: Page, state: State) {
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const raw = req.postData();
    const body = raw ? JSON.parse(raw) : undefined;
    if (method !== "GET") state.requests.push({ method, path, body });
    if (path === "/api/aerie/settings" && method === "GET") {
      if (state.settingsStatus !== 200) {
        return route.fulfill({ status: state.settingsStatus, json: { message: state.settingsMessage } });
      }
      return route.fulfill({ json: state.settings });
    }
    if (path === "/api/aerie/settings/extras" && method === "PUT") {
      state.settings = { ...state.settings, extras: body };
      return route.fulfill({ json: { success: true } });
    }
    if (path === "/api/labels") {
      if (state.labelsStatus !== 200) {
        return route.fulfill({ status: state.labelsStatus, json: { message: "Labels are unavailable" } });
      }
      return route.fulfill({ json: state.labels });
    }
    if (path === "/api/events" && method === "GET") {
      if (state.eventsStatus !== 200) {
        return route.fulfill({ status: state.eventsStatus, json: { message: state.eventsMessage } });
      }
      return route.fulfill({
        json: state.events,
        headers: { "X-Total-Count": String(state.total) },
      });
    }
    if (path === "/api/events/summary") {
      if (state.summaryStatus !== 200) {
        return route.fulfill({ status: state.summaryStatus, json: { message: "summary down" } });
      }
      return route.fulfill({ json: state.summary });
    }
    if (path.startsWith("/api/events/") && path.endsWith("/thumbnail.jpg")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG });
    }
    if (path === "/api/aerie/overview") return route.fulfill({ json: overviewBody(state) });
    if (path === "/api/aerie/people" && method === "GET") {
      if (state.peopleStatus !== 200) {
        return route.fulfill({ status: state.peopleStatus, json: { message: state.peopleMessage } });
      }
      return route.fulfill({ json: state.people });
    }
    if (path.startsWith("/api/aerie/faces/") && path.endsWith("/thumbnail.jpg")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG });
    }
    if (path === "/api/health") return route.fulfill({ json: { status: "ok", node: "lab" } });
    if (path === "/api/cameras") return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { message: `unmocked ${method} ${path}` } });
  });
}

async function openDetection(page: Page) {
  await page.goto("/aerie/#/detection");
  await expect(page.getByRole("heading", { level: 1, name: "Detection" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Enable detection" })).toBeVisible();
}

test("the nav rail links to Detection and the page shows live activity", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await page.goto("/aerie/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link")).toHaveCount(10);
  const detectionLink = nav.getByRole("link", { name: "Detection", exact: true });
  await expect(detectionLink).toBeVisible();
  await expect(nav.getByRole("link", { name: "Faces", exact: true })).toBeVisible();
  await detectionLink.click();

  await expect(page).toHaveURL(/#\/detection$/);
  await expect(page).toHaveTitle("Detection - Aerie");
  await expect(detectionLink).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 1, name: "Detection" })).toBeVisible();

  const tiles = page.getByRole("group", { name: "Detection summary" });
  await expect(tiles).toContainText("Active");
  await expect(tiles).toContainText("6");
  await expect(tiles).toContainText("events today");
  await expect(tiles).toContainText("3 of 3");
  await expect(tiles).toContainText("2 of 2");
  await expect(tiles).toContainText("cameras detecting");

  const pipeline = page.getByRole("list", { name: "Detection pipeline stages" });
  for (const stage of ["Camera frames", "Motion", "Detection types", "Tracking", "Events"]) {
    await expect(pipeline).toContainText(stage);
  }
  await expect(page.getByText("Live flow")).toBeVisible();

  const feed = page.getByRole("list", { name: "Recent detections" });
  await expect(feed.getByRole("listitem")).toHaveCount(2);
  await expect(feed).toContainText("Person");
  await expect(feed).toContainText("Front Yard");
  await expect(feed).toContainText("92%");
  await expect(feed).toContainText("ongoing");
  await expect(feed).toContainText("Motion");
  await expect(feed).toContainText("Drive");
  await expect(feed.locator('img[src="/api/events/e1/thumbnail.jpg"]')).toHaveCount(1);
  await expect(page.getByText("12 kept · 2 shown", { exact: false })).toBeVisible();

  const mix = page.getByRole("list", { name: "Events by label" });
  await expect(mix).toContainText("Motion");
  await expect(mix).toContainText("Person");

  // All switches are labelled and checked by default.
  for (const name of [
    "Enable detection",
    "Motion detection",
    "Person detection",
    "Car detection",
    "Analyse video for motion",
    "Follow what moves",
    "Keep events",
    "Detect on Front Yard",
    "Detect on Drive",
  ]) {
    await expect(page.getByRole("switch", { name, exact: true })).toBeChecked();
  }
  await expect(page.getByRole("heading", { level: 2, name: "Detection types" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Detection stages" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Detection by camera" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Detection for Front Yard" })).toContainText("4 events kept");
  await expect(page.getByRole("article", { name: "Detection for Front Yard" })).toContainText("Motion now");
  await expect(page.getByRole("article", { name: "Detection for Drive" })).toContainText("5 events kept");

  // Navigating away restores the title through the next page.
  await nav.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).not.toHaveTitle("Detection - Aerie");
});

test("master switch off shows the callout, disables children, resets and saves the full payload", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await openDetection(page);
  const master = page.getByRole("switch", { name: "Enable detection" });
  const childNames = [
    "Motion detection",
    "Person detection",
    "Car detection",
    "Analyse video for motion",
    "Follow what moves",
    "Keep events",
    "Detect on Front Yard",
    "Detect on Drive",
  ];

  await master.click();
  await expect(master).not.toBeChecked();
  await expect(
    page.getByText(
      "Detection is off — recordings and uploads continue; motion analysis, tracked objects and events stop.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Detection paused")).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
  for (const name of childNames) {
    await expect(page.getByRole("switch", { name, exact: true })).toBeDisabled();
    await expect(page.getByRole("switch", { name, exact: true })).toBeChecked();
  }
  await expect(page.getByRole("group", { name: "Detection summary" })).toContainText("0 of 2");
  await expect(page.getByText("Flow paused")).toBeVisible();

  // Reset discards the draft change and restores the saved state.
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(master).toBeChecked();
  await expect(page.getByText(/Detection is off —/)).toHaveCount(0);
  await expect(page.getByText("Changes reset to the saved values.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  for (const name of childNames) await expect(page.getByRole("switch", { name, exact: true })).toBeEnabled();

  // Turning the master off again and saving sends every key.
  await master.click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Cameras reconnect; detection is off.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect(master).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Person detection", exact: true })).toBeDisabled();
  await expect(page.getByText(/Detection is off —/)).toBeVisible();
  expect(state.requests.filter((r) => r.method === "PUT")).toEqual([
    {
      method: "PUT",
      path: "/api/aerie/settings/extras",
      body: {
        enabled: false,
        motion: true,
        detection: true,
        events: true,
        people: false,
        pause_on_battery: false,
        types: { motion: true, person: true, car: true },
        cameras: { front_yard: true, drive: true },
        groups: {},
        sensitivity: {
          motion_threshold: 30,
          motion_contour_area: 10,
          detection_min_share: 0.001,
          detection_min_area: 0,
          face_min_size: 24,
          people_min_similarity: 0.7,
          face_merge_similarity: 0.75,
          people_window_seconds: 30,
        },
      },
    },
  ]);
});

test("type, stage and camera changes show warnings and save with every displayed key", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await openDetection(page);

  await page.getByRole("switch", { name: "Car detection", exact: true }).click();
  await expect(page.getByText("2 of 3 enabled")).toBeVisible();

  await page.getByRole("switch", { name: "Analyse video for motion", exact: true }).click();
  await expect(page.getByText("Cameras reconnect without motion analysis.")).toBeVisible();
  await expect(
    page.getByText("While motion analysis is off there are no new events and the live view and timeline show no motion."),
  ).toBeVisible();

  await page.getByRole("switch", { name: "Follow what moves", exact: true }).click();
  await expect(page.getByText("Tracking and events pause.")).toBeVisible();

  await page.getByRole("switch", { name: "Keep events", exact: true }).click();
  await expect(page.getByText("Recordings continue without new events.")).toBeVisible();

  await page.getByRole("switch", { name: "Detect on Drive", exact: true }).click();
  await expect(page.getByText("1 of 2 cameras on")).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Cameras reconnect without motion analysis.")).toBeVisible();
  await expect(page.getByRole("switch", { name: "Car detection", exact: true })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Keep events", exact: true })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Detect on Drive", exact: true })).not.toBeChecked();
  expect(state.requests.filter((r) => r.method === "PUT")).toEqual([
    {
      method: "PUT",
      path: "/api/aerie/settings/extras",
      body: {
        enabled: true,
        motion: false,
        detection: false,
        events: false,
        people: false,
        pause_on_battery: false,
        types: { motion: true, person: true, car: false },
        cameras: { front_yard: true, drive: false },
        groups: {},
        sensitivity: {
          motion_threshold: 30,
          motion_contour_area: 10,
          detection_min_share: 0.001,
          detection_min_area: 0,
          face_min_size: 24,
          people_min_similarity: 0.7,
          face_merge_similarity: 0.75,
          people_window_seconds: 30,
        },
      },
    },
  ]);
});

test("sensitivity presets and custom thresholds save the percent as a share", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await openDetection(page);

  await expect(page.getByRole("heading", { level: 2, name: "Sensitivity" })).toBeVisible();
  const chip = page.locator(".detection-sensitivity-chip");
  await expect(chip).toHaveText("Balanced");
  const high = page.getByRole("button", { name: /High sensitivity/ });
  const balanced = page.getByRole("button", { name: /Balanced/ });
  const low = page.getByRole("button", { name: /Low sensitivity/ });
  await expect(balanced).toHaveAttribute("aria-pressed", "true");

  const threshold = page.locator("#sensitivity-motion-threshold");
  const area = page.locator("#sensitivity-motion-area");
  const size = page.locator("#sensitivity-min-size");
  const minArea = page.locator("#sensitivity-min-area");
  await expect(threshold).toHaveValue("30");
  await expect(area).toHaveValue("10");
  await expect(size).toHaveValue("0.10");
  await expect(minArea).toHaveValue("0");

  // Low sensitivity raises motion thresholds and the minimum detection size.
  await low.click();
  await expect(low).toHaveAttribute("aria-pressed", "true");
  await expect(high).toHaveAttribute("aria-pressed", "false");
  await expect(chip).toHaveText("Low sensitivity");
  await expect(threshold).toHaveValue("50");
  await expect(area).toHaveValue("40");
  await expect(size).toHaveValue("0.50");
  await expect(minArea).toHaveValue("0");
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Motion sensitivity changes reconnect cameras.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect(chip).toHaveText("Low sensitivity");
  expect(state.requests.filter((r) => r.method === "PUT")).toEqual([
    {
      method: "PUT",
      path: "/api/aerie/settings/extras",
      body: {
        enabled: true,
        motion: true,
        detection: true,
        events: true,
        people: false,
        pause_on_battery: false,
        types: { motion: true, person: true, car: true },
        cameras: { front_yard: true, drive: true },
        groups: {},
        sensitivity: {
          motion_threshold: 50,
          motion_contour_area: 40,
          detection_min_share: 0.005,
          detection_min_area: 0,
          face_min_size: 24,
          people_min_similarity: 0.7,
          face_merge_similarity: 0.75,
          people_window_seconds: 30,
        },
      },
    },
  ]);

  // Editing one field marks the preset as Custom; Reset restores the saved preset.
  await threshold.fill("65");
  await threshold.blur();
  await expect(chip).toHaveText("Custom");
  await expect(page.getByRole("button", { name: "Reset" })).toBeEnabled();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(chip).toHaveText("Low sensitivity");
  await expect(threshold).toHaveValue("50");
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();

  // A custom change saves as the same share and keeps the other values.
  await threshold.fill("65");
  await threshold.blur();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Motion sensitivity changes reconnect cameras.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  const puts = state.requests.filter((r) => r.method === "PUT");
  expect(puts).toHaveLength(2);
  expect(puts[1].body.sensitivity).toEqual({
    motion_threshold: 65,
    motion_contour_area: 40,
    detection_min_share: 0.005,
    detection_min_area: 0,
    face_min_size: 24,
    people_min_similarity: 0.7,
    face_merge_similarity: 0.75,
    people_window_seconds: 30,
  });

  // Master off disables the sensitivity controls while keeping their values.
  const faceSize = page.locator("#sensitivity-face-min-size");
  const matchThreshold = page.locator("#sensitivity-people-match");
  const countWindow = page.locator("#sensitivity-people-window");
  expect(await faceSize.inputValue()).toBe("24");
  expect(await matchThreshold.inputValue()).toBe("70");
  expect(await countWindow.inputValue()).toBe("30");
  await page.getByRole("switch", { name: "Enable detection" }).click();
  for (const button of [high, balanced, low]) await expect(button).toBeDisabled();
  for (const field of [threshold, area, size, minArea, faceSize, matchThreshold, countWindow]) await expect(field).toBeDisabled();
  await expect(threshold).toHaveValue("65");
  await page.getByRole("switch", { name: "Enable detection" }).click();
  for (const button of [high, balanced, low]) await expect(button).toBeEnabled();
  for (const field of [threshold, area, size, minArea, faceSize, matchThreshold, countWindow]) await expect(field).toBeEnabled();
  await expect(threshold).toHaveValue("65");
});

test("activity errors are honest with retry, and an empty suite shows empty states", async ({ page }) => {
  const state = makeState({ eventsStatus: 500 });
  await mockApi(page, state);
  await openDetection(page);

  await expect(page.getByText("Activity could not be read")).toBeVisible();
  await expect(page.getByText("events backend down")).toBeVisible();
  await expect(page.getByText("Label mix is unavailable while the activity read fails.")).toBeVisible();
  const tiles = page.getByRole("group", { name: "Detection summary" });
  await expect(tiles).toContainText("—");
  await expect(page.getByRole("list", { name: "Recent detections" })).toHaveCount(0);

  state.eventsStatus = 200;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("list", { name: "Recent detections" })).toBeVisible();
  await expect(page.getByText("Activity could not be read")).toHaveCount(0);
  await expect(tiles).toContainText("6");

  // Empty activity after a reload keeps the honest empty copy.
  state.events = [];
  state.total = 0;
  state.summary = [];
  state.overviewCameras = [];
  await page.reload();
  await expect(page.getByText("No detections yet")).toBeVisible();
  await expect(page.getByText("Events appear here when a camera detects motion or a tracked object.")).toBeVisible();
  await expect(page.getByText("No labels to show yet. Kept events will break down by label here.")).toBeVisible();
  await page.getByRole("switch", { name: "Enable detection" }).click();
  await expect(
    page.getByText("Detection is paused by the master switch. Turn it on and save to start keeping events."),
  ).toBeVisible();
});

test("missing labels fall back to motion, failed summary stays unavailable and non-persistent settings warn", async ({
  page,
}) => {
  const state = makeState({
    labelsStatus: 404,
    labels: [],
    summaryStatus: 501,
    settings: {
      extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: {} },
      cameras: [],
      persistent: false,
    },
    overviewCameras: [],
  });
  await mockApi(page, state);
  await openDetection(page);

  await expect(page.getByRole("list", { name: "Recent detections" })).toBeVisible();
  await expect(
    page.getByText("Changes here last until the next restart. Set node.settings_file to keep them."),
  ).toBeVisible();
  await expect(page.getByRole("switch", { name: "Motion detection", exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Person detection", exact: true })).toHaveCount(0);
  await expect(page.getByText("1 of 1 enabled")).toBeVisible();
  await expect(page.getByText("No cameras are in the pool yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Open Settings to find cameras/ })).toHaveAttribute(
    "href",
    "#/settings?tab=cameras",
  );
  await expect(page.getByText("events today (summary unavailable)")).toBeVisible();
  const tiles = page.getByRole("group", { name: "Detection summary" });
  await expect(tiles).toContainText("—");
  await expect(page.getByText("From the most recent events")).toBeVisible();
  await expect(
    page.getByText("The grouped summary is unavailable, so these counts cover the latest events only."),
  ).toBeVisible();
});

test("keyboard activation works on the master switch and focus is visible", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await openDetection(page);
  const master = page.getByRole("switch", { name: "Enable detection" });
  let focused = false;
  for (let i = 0; i < 30 && !focused; i++) {
    await page.keyboard.press("Tab");
    focused = await master.evaluate((el) => el === document.activeElement);
  }
  expect(focused).toBe(true);
  await page.keyboard.press("Space");
  await expect(master).not.toBeChecked();
  await expect(page.getByText(/Detection is off —/)).toBeVisible();
  await expect(page.getByRole("switch", { name: "Keep events", exact: true })).toBeDisabled();
  const outline = await master.evaluate((el) => {
    const s = getComputedStyle(el);
    return { width: s.outlineWidth, style: s.outlineStyle };
  });
  expect(outline.style).not.toBe("none");
  expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(1);
});

test("people counting, camera groups and face sensitivity save together and show live counts", async ({ page }) => {
  const state = makeState();
  const sec = Date.now() / 1000;
  state.people = {
    enabled: true,
    cameras: {
      front_yard: {
        count: 2,
        people: [
          { id: "p1", name: "Alex", known: true, last_seen: sec - 5, thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" },
          { id: "c1", name: "", known: false, last_seen: sec - 10, thumbnail_url: "/api/aerie/faces/c1/thumbnail.jpg" },
        ],
      },
      drive: { count: 0, people: [] },
    },
    groups: {
      Porch: {
        cameras: ["front_yard", "drive"],
        count: 2,
        people: [{ id: "p1", name: "Alex", known: true, last_seen: sec - 5, thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" }],
      },
    },
  };
  await mockApi(page, state);
  await openDetection(page);

  // People counting is off by default and shows no live counts.
  const countSwitch = page.getByRole("switch", { name: "Count people" });
  await expect(countSwitch).not.toBeChecked();
  await expect(page.getByText("People counting is off")).toBeVisible();
  await expect(
    page.getByText("No camera groups yet. Group cameras in the same room to combine their people count."),
  ).toBeVisible();
  await expect(page.getByRole("article", { name: "People on Front Yard" })).toHaveCount(0);

  await countSwitch.click();
  const front = page.getByRole("article", { name: "People on Front Yard" });
  await expect(front).toBeVisible();
  await expect(front).toContainText("2");
  await expect(front).toContainText("Alex");
  await expect(front).toContainText("Unknown face");
  await expect(front.locator("img")).toHaveCount(2);
  await expect(page.getByRole("article", { name: "People on Drive" })).toContainText("No one counted here right now.");

  // Add a camera group with two cameras.
  await page.getByLabel("Group name").fill("Porch");
  await page.getByRole("checkbox", { name: "Include Front Yard in group" }).check();
  await page.getByRole("checkbox", { name: "Include Drive in group" }).check();
  await page.getByRole("button", { name: "Add group" }).click();
  const group = page.getByRole("article", { name: "Camera group Porch" });
  await expect(group).toBeVisible();
  await expect(group).toContainText("Front Yard");
  await expect(group).toContainText("Drive");
  await expect(group).toContainText("people counted now");
  await expect(group).toContainText("Alex");

  // People sensitivity controls load their defaults; edit them.
  const faceSize = page.locator("#sensitivity-face-min-size");
  const match = page.locator("#sensitivity-people-match");
  const countWindow = page.locator("#sensitivity-people-window");
  await expect(faceSize).toHaveValue("24");
  await expect(match).toHaveValue("70");
  await expect(countWindow).toHaveValue("30");
  await faceSize.fill("32");
  await faceSize.blur();
  await match.fill("80");
  await match.blur();
  await countWindow.fill("45");
  await countWindow.blur();

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  const puts = state.requests.filter((r) => r.method === "PUT");
  expect(puts).toHaveLength(1);
  expect(puts[0].body.people).toBe(true);
  expect(puts[0].body.groups).toEqual({ Porch: ["front_yard", "drive"] });
  expect(puts[0].body.sensitivity).toEqual({
    motion_threshold: 30,
    motion_contour_area: 10,
    detection_min_share: 0.001,
    detection_min_area: 0,
    face_min_size: 32,
    people_min_similarity: 0.8,
    face_merge_similarity: 0.75,
    people_window_seconds: 45,
  });

  // Group management also works after saving: rename then remove.
  await page.getByRole("button", { name: "Rename group Porch" }).click();
  await page.getByLabel("New name for group Porch").fill("Entry");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("article", { name: "Camera group Entry" })).toBeVisible();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByRole("article", { name: "Camera group Porch" })).toBeVisible();
});

test.describe("responsive layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("390px stacks controls without horizontal overflow", async ({ page }) => {
    const state = makeState();
    await mockApi(page, state);
    await openDetection(page);
    await expect(page.getByRole("list", { name: "Recent detections" })).toBeVisible();
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth - window.innerWidth,
      pane: (() => {
        const el = document.querySelector(".app-content") as HTMLElement | null;
        return el ? el.scrollWidth - el.clientWidth : 0;
      })(),
    }));
    expect(overflow.doc).toBeLessThanOrEqual(0);
    expect(overflow.pane).toBeLessThanOrEqual(0);
    await expect(page.getByRole("heading", { level: 2, name: "Detection by camera" })).toBeVisible();
    await page.getByRole("heading", { level: 2, name: "Detection by camera" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("switch", { name: "Detect on Drive", exact: true })).toBeVisible();
  });
});

test.describe("1024px layout", () => {
  test.use({ viewport: { width: 1024, height: 768 } });
  test("1024px keeps the rail and stacks panels without horizontal overflow", async ({ page }) => {
    const state = makeState();
    await mockApi(page, state);
    await openDetection(page);
    await expect(page.locator(".app-rail")).toBeVisible();
    await expect(page.getByRole("list", { name: "Recent detections" })).toBeVisible();
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth - window.innerWidth,
      pane: (() => {
        const el = document.querySelector(".app-content") as HTMLElement | null;
        return el ? el.scrollWidth - el.clientWidth : 0;
      })(),
    }));
    expect(overflow.doc).toBeLessThanOrEqual(0);
    expect(overflow.pane).toBeLessThanOrEqual(0);
  });
});
