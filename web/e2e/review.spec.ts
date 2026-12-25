// Review: the rolling Last 24 Hours default, day timeline, filters, event
// cards, detail drawer, previews, multi-select, Motion mode, sharing/mobile
// and accessibility. API routes are mocked so every state is deterministic.
import { expect, test, type Page } from "@playwright/test";

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = dayKey(now);
const dayTitle = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(d);
// Unix seconds for a local time on the test day.
const at = (h: number, m: number, s = 0) =>
  Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, s).getTime() / 1000);
const dayStart = at(0, 0);
const dayEnd = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() / 1000);
const DAY = dayEnd - dayStart;

// A 1x1 PNG stands in for snapshots and thumbnails in the mocked flows.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
// A real one second MP4 so hover previews and the drawer clip player can load
// metadata and play in Chromium while has_clip stays false like live events.
const CLIP_MP4 = Buffer.from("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", "base64");

const DAY_ROUTE = `/aerie/#/review?range=day&day=${today}`;

type ReviewEvent = {
  id: string;
  camera: string;
  label: string;
  sub_label?: string | null;
  start_time: number;
  end_time: number | null;
  score: number;
  top_score: number;
  stationary: boolean;
  box: [number, number, number, number];
  zones: string[];
  entered_zones: string[];
  has_clip: boolean;
  has_snapshot: boolean;
};

const person: ReviewEvent = {
  id: "ev-person",
  camera: "cam0",
  label: "person",
  sub_label: "adult",
  start_time: at(3, 15),
  end_time: at(3, 20),
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: ["porch"],
  entered_zones: ["porch"],
  has_clip: true,
  has_snapshot: true,
};

const motion: ReviewEvent = {
  id: "ev-motion",
  camera: "cam0",
  label: "motion",
  sub_label: null,
  start_time: at(3, 10),
  end_time: at(3, 12),
  score: 0.01,
  top_score: 0.03,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

const car: ReviewEvent = {
  id: "ev-car",
  camera: "cam1",
  label: "car",
  sub_label: null,
  start_time: at(5, 40),
  end_time: null,
  score: 0.7,
  top_score: 0.75,
  stationary: true,
  box: [0, 0, 10, 10],
  zones: ["drive"],
  entered_zones: ["drive"],
  has_clip: false,
  has_snapshot: false,
};

const bins = [
  { start_time: at(3, 10), motion: 60, camera: "cam0" },
  { start_time: at(5, 40), motion: 90, camera: "cam1" },
];

const CONFIG_24H = {
  ui: { time_format: "24hour" },
  cameras: { cam0: { zones: { porch: {} } }, cam1: { zones: { drive: {} } } },
  camera_groups: {},
  zones: {},
};

type MockOptions = {
  empty?: boolean;
  errors?: boolean;
  deleteFails?: boolean;
  events?: ReviewEvent[];
  many?: number;
  config?: unknown;
  clip?: "missing" | "ok";
  previews?: "missing" | "ok";
  motionEmpty?: boolean;
  motionBins?: { start_time: number; motion: number; camera: string }[];
  linked?: Record<string, ReviewEvent>;
};

async function mockReview(page: Page, options: MockOptions = {}) {
  const manyEvents = options.many
    ? Array.from({ length: options.many }, (_, i): ReviewEvent => ({
        ...motion,
        id: `ev-many-${String(i).padStart(3, "0")}`,
        label: i % 2 === 0 ? "person" : "motion",
        sub_label: null,
        start_time: dayStart + 60 + i * 45,
        end_time: dayStart + 60 + i * 45 + 30,
      }))
    : null;
  const state = {
    events: options.events ?? manyEvents ?? (options.empty ? [] : [person, motion, car]),
    eventsCalls: [] as string[],
    motionCalls: [] as string[],
    daysCalls: [] as string[],
    previewCalls: [] as string[],
    clipCalls: [] as string[],
    deleteCalls: [] as string[],
    failing: !!options.errors,
  };
  await page.route(/\/api\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === "/api/config") return route.fulfill({ json: options.config ?? CONFIG_24H });
    if (path === "/api/cameras") {
      return route.fulfill({
        json: options.empty ? [] : [{ name: "cam0", running_here: true }, { name: "cam1", running_here: true }],
      });
    }
    if (path === "/api/labels") return route.fulfill({ json: ["person", "car", "motion"] });
    if (path === "/api/recordings/summary") {
      state.daysCalls.push(url.search);
      return route.fulfill({ json: { [today]: true } });
    }
    if (path.startsWith("/api/preview/")) {
      state.previewCalls.push(path);
      const parts = path.split("/");
      const camera = decodeURIComponent(parts[3] ?? "");
      const start = parts[5] ?? "0";
      const end = parts[7] ?? "1";
      if (options.previews === "ok") {
        return route.fulfill({
          json: [{ camera, src: `/vod/${camera}/start/${start}/end/${end}/master.m3u8`, type: "application/vnd.apple.mpegurl" }],
        });
      }
      return route.fulfill({ status: 404, json: { message: "No previews found." } });
    }
    if (path.startsWith("/vod/")) {
      return route.fulfill({ status: 200, contentType: "application/vnd.apple.mpegurl", body: "#EXTM3U\n" });
    }
    if (path === "/api/review/activity/motion") {
      state.motionCalls.push(url.search);
      if (state.failing) return route.fulfill({ status: 500, json: { message: "motion is down" } });
      return route.fulfill({ json: options.motionEmpty || options.empty ? [] : (options.motionBins ?? bins) });
    }
    if (path === "/api/events" && method === "GET") {
      state.eventsCalls.push(url.search);
      if (state.failing) return route.fulfill({ status: 500, json: { message: "events are down" } });
      return route.fulfill({ json: state.events });
    }
    if (/^\/api\/events\/[^/]+\/(thumbnail|snapshot)\.jpg$/.test(path)) {
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    }
    // The event clip and the hover preview (a camera time range) share the
    // same mocked media.
    if (/^\/api\/events\/[^/]+\/clip\.mp4$/.test(path) || /^\/api\/[^/]+\/start\/[^/]+\/end\/[^/]+\/clip\.mp4$/.test(path)) {
      state.clipCalls.push(path);
      if (options.clip === "ok") {
        return route.fulfill({ status: 200, contentType: "video/mp4", body: CLIP_MP4 });
      }
      return route.fulfill({ status: 404, json: { message: "No clip" } });
    }
    const one = /^\/api\/events\/([^/]+)$/.exec(path);
    if (one && method === "GET") {
      const id = decodeURIComponent(one[1]);
      const found = options.linked?.[id] ?? state.events.find((e) => e.id === id);
      if (found) return route.fulfill({ json: found });
      return route.fulfill({ status: 404, json: { message: "Event not found." } });
    }
    if (one && method === "DELETE") {
      const id = decodeURIComponent(one[1]);
      state.deleteCalls.push(id);
      if (options.deleteFails) return route.fulfill({ status: 500, json: { message: "delete failed" } });
      state.events = state.events.filter((e) => e.id !== id);
      return route.fulfill({ json: { success: true } });
    }
    if (path === "/api/aerie/overview") {
      return route.fulfill({ status: 404, json: { message: "not mocked" } });
    }
    return route.fulfill({ status: 404, json: { message: `not mocked: ${path}` } });
  });
  return state;
}

// x position on a timeline box for a time on the day.
function xAt(box: { x: number; width: number }, t: number) {
  return box.x + ((t - dayStart) / DAY) * box.width;
}

async function setRangeValue(locator: import("@playwright/test").Locator, value: string) {
  await locator.evaluate((el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test("default view is the rolling Last 24 Hours window and day navigation resets to it", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto("/aerie/#/review");

  await expect(page.getByText("Last 24 Hours")).toBeVisible();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset to Last 24 Hours" })).toHaveCount(0);

  // The first requests cover the rolling 24 hour window and ask for 500 events.
  const firstEventQuery = new URLSearchParams(state.eventsCalls[0]);
  const before = Number(firstEventQuery.get("before"));
  const after = Number(firstEventQuery.get("after"));
  const nowSec = Math.floor(Date.now() / 1000);
  expect(Math.abs(before - nowSec)).toBeLessThan(15);
  expect(after).toBe(before - 86400);
  expect(firstEventQuery.get("limit")).toBe("500");
  const firstMotionQuery = new URLSearchParams(state.motionCalls[0]);
  expect(Math.abs(Number(firstMotionQuery.get("before")) - before)).toBeLessThan(15);
  expect(Number(firstMotionQuery.get("after"))).toBe(Number(firstMotionQuery.get("before")) - 86400);

  // Picking a day switches to that calendar day's bounds and shows day controls.
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayStart = Math.floor(yesterday.getTime() / 1000);
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByText(dayTitle(yesterday))).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Reset to Last 24 Hours" })).toBeVisible();
  await expect.poll(() => new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]).get("after")).toBe(String(yesterdayStart));
  expect(page.url()).toContain("range=day");
  expect(page.url()).toContain("day=" + dayKey(yesterday));

  // Reset returns to the rolling window.
  await page.getByRole("button", { name: "Reset to Last 24 Hours" }).click();
  await expect(page.getByText("Last 24 Hours")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset to Last 24 Hours" })).toHaveCount(0);
  await expect
    .poll(() => {
      const q = new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]);
      return Number(q.get("before")) - Number(q.get("after"));
    })
    .toBe(86400);
  expect(page.url()).not.toContain("range=day");

  // Today selects today's calendar day; the next day is disabled.
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByText(dayTitle(now))).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
});

test("Yesterday in the header loads that day and marks it pressed", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const todayButton = page.getByRole("button", { name: "Today" });
  const yesterdayButton = page.getByRole("button", { name: "Yesterday" });
  await expect(todayButton).toHaveAttribute("aria-pressed", "true");

  await yesterdayButton.click();

  await expect(yesterdayButton).toHaveAttribute("aria-pressed", "true");
  await expect(todayButton).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(new RegExp(`day=${dayKey(yesterday)}`));
  await expect(page.getByText(dayTitle(yesterday))).toBeVisible();
  await expect
    .poll(() => new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]).get("after"))
    .toBe(String(Math.floor(yesterday.getTime() / 1000)));
});

test("day view shows the motion timeline, event markers and event cards", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);

  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText(dayTitle(now))).toBeVisible();
  await expect(page.getByText("5 minute bins")).toBeVisible();

  // Motion bars fill the day, hour labels are clear, one marker per event.
  const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute("aria-valuemax", String(DAY));
  await expect(page.locator(".review-bar")).toHaveCount(288);
  await expect(page.locator(".review-marker")).toHaveCount(3);
  await expect(page.locator(".review-marker[data-label='person']")).toBeVisible();
  await expect(page.getByText("04:00", { exact: true })).toBeVisible();
  await expect(page.getByText("20:00", { exact: true })).toBeVisible();

  // Event cards carry labels, zones, status, duration and score.
  const personCard = page.getByRole("button", { name: /person on cam0/ });
  await expect(personCard).toBeVisible();
  await expect(personCard.getByText("person · adult")).toBeVisible();
  await expect(personCard.getByText("porch")).toBeVisible();
  await expect(personCard.getByText("Ended", { exact: true })).toBeVisible();
  await expect(personCard.getByText("5m 0s")).toBeVisible();
  await expect(personCard.getByText("score 92%")).toBeVisible();
  const carCard = page.getByRole("button", { name: /car on cam1/ });
  await expect(carCard.getByText("Ongoing", { exact: true })).toBeVisible();
  await expect(carCard.getByText("stationary")).toBeVisible();
  await expect(carCard.getByText("drive")).toBeVisible();
  await expect(carCard.locator('[aria-label="No picture"]')).toBeVisible();
  await expect(page.getByText("03:00 – 04:00")).toBeVisible();

  // Keyboard control moves the cursor.
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", "300");
  await page.keyboard.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "0");

  // Hover shows the crosshair tooltip with time, motion and event count.
  // Aim inside the bin, not at its edge: a fractional pixel at the boundary
  // can round into the previous bin when the content width changes.
  const box = (await slider.boundingBox())!;
  await page.mouse.move(xAt(box, at(3, 12, 30)), box.y + 30);
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("03:10 – 03:15");
  await expect(tooltip).toContainText("motion on cam0");
  await expect(tooltip).toContainText("1 event starting in this bin");
  await page.mouse.move(box.x + 1, box.y - 20);
  await expect(page.getByRole("tooltip")).toBeHidden();

  // Dragging a time range filters the event list and shows a persistent chip
  // and band. Aim just inside the boundaries so pixel rounding stays in the
  // same minute (the shell's 52px rail makes the content wider).
  await page.mouse.move(xAt(box, at(3, 0, 45)), box.y + 30);
  await page.mouse.down();
  await page.mouse.move(xAt(box, at(3, 30, 45)), box.y + 30, { steps: 8 });
  await expect(page.getByRole("tooltip")).toContainText("03:00 – 03:30");
  await page.mouse.up();
  await expect(page.getByText("2 of 3 events")).toBeVisible();
  await expect(page.locator(".review-event-card")).toHaveCount(2);
  await expect(page.locator(".review-event-card#review-event-ev-car")).toHaveCount(0);
  await expect(page.locator(".review-selection")).toBeVisible();
  await expect(page.locator(".ant-tag", { hasText: "03:00 – 03:30" })).toBeVisible();

  // Clearing the selection restores all events.
  await page.locator('[aria-label="Clear time selection"]').click();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.locator(".review-selection")).toHaveCount(0);

  // Clicking a marker in the marker lane jumps to and highlights its card.
  await page.mouse.click(xAt(box, at(5, 40)), box.y + 100);
  await expect(page.locator("#review-event-ev-car")).toHaveAttribute("data-active", "true");
});

test("filters narrow events, show the active count and clear", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();

  // Text search.
  await page.getByLabel("Search events").fill("person");
  await expect(page.getByText("1 of 3 events")).toBeVisible();
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await expect(page.locator("#review-event-ev-person")).toBeVisible();
  await expect(page.getByText("1 filter active")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible();

  // Camera select narrows to cam1 (the car).
  await page.getByRole("combobox", { name: "Filter by camera" }).click();
  await page.locator('.ant-select-item-option[title="cam1"]').click();
  await expect(page.getByText("1 of 3 events")).toBeVisible();
  await expect(page.locator("#review-event-ev-car")).toBeVisible();
  await expect(page.getByText("1 filter active")).toBeVisible();

  // Adding a label with no matching event shows the filtered empty state.
  await page.getByRole("combobox", { name: "Filter by label" }).click();
  await page.locator('.ant-select-item-option[title="person"]').click();
  await expect(page.getByText("2 filters active")).toBeVisible();
  await expect(page.getByText("No events on this day match the filters.")).toBeVisible();

  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText("Filters", { exact: true })).toBeVisible();
});

test("filters offer configured zones and camera groups from /api/config", async ({ page }) => {
  const config = {
    ui: { time_format: "24hour" },
    zones: { configzone: {} },
    camera_groups: { front: { cameras: ["cam0"] } },
    cameras: {
      cam0: { zones: { porch: {}, yard: {} }, objects: { track: ["person", "dog"] }, review: { alerts: { required_zones: ["gate"] } } },
      cam1: { zones: { drive: {} } },
    },
  };
  await mockReview(page, { config, events: [person, motion, { ...car, zones: ["drive"], entered_zones: [] }] });
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();

  // Config-only zone appears even though no event has it.
  await page.getByRole("combobox", { name: "Filter by zone" }).click();
  await expect(page.locator('.ant-select-item-option[title="configzone"]')).toBeVisible();
  await expect(page.locator('.ant-select-item-option[title="gate"]')).toBeVisible();
  // A zones-only event (entered_zones empty) matches the zone filter too.
  await page.locator('.ant-select-item-option[title="drive"]').click();
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await expect(page.locator("#review-event-ev-car")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page.getByText("3 events")).toBeVisible();

  // Camera group quick filter narrows to its cameras and lands in the URL.
  await page.getByRole("combobox", { name: "Filter by camera group" }).click();
  await page.locator('.ant-select-item-option[title="front (1)"]').click();
  await expect(page.getByText("2 of 3 events")).toBeVisible();
  await expect(page.locator("#review-event-ev-person")).toBeVisible();
  await expect(page.locator("#review-event-ev-car")).toHaveCount(0);
  expect(page.url()).toContain("group=front");
});

test("all events beyond the old 100 limit load with limit=500", async ({ page }) => {
  const state = await mockReview(page, { many: 150 });
  await page.goto(DAY_ROUTE);
  await expect(page.locator(".review-event-card")).toHaveCount(150);
  await expect(page.getByText("150 events")).toBeVisible();
  await expect(page.getByText(/newest 100/)).toHaveCount(0);
  expect(state.eventsCalls.some((q) => q.includes("limit=500"))).toBe(true);
});

test("polling refreshes data and shows the New Items To Review banner", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByRole("button", { name: "View new review items" })).toHaveCount(0);

  // A new event appears on the server; a visibility-triggered poll (the same
  // refresh path the 30 second interval uses) picks it up.
  const fresh: ReviewEvent = { ...motion, id: "ev-fresh", label: "person", start_time: at(4, 0), end_time: at(4, 1) };
  state.events.push(fresh);
  const callsBefore = state.eventsCalls.length;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => state.eventsCalls.length).toBeGreaterThan(callsBefore);
  await expect(page.getByText("4 events")).toBeVisible();
  await expect(page.locator("#review-event-ev-fresh")).toBeVisible();
  const banner = page.getByRole("button", { name: "View new review items" });
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText("New Items To Review");

  const beforeClick = state.eventsCalls.length;
  await banner.click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => state.eventsCalls.length).toBeGreaterThan(beforeClick);
  await expect(page.locator(".review-event-card")).toHaveCount(4);
});

test("event drawer shows snapshot, metadata, downloads, navigation and delete", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  await page.getByRole("button", { name: /person on cam0/ }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByAltText("Snapshot of person on cam0")).toBeVisible();
  await expect(dialog.getByAltText("Snapshot of person on cam0")).toHaveAttribute("src", "/api/events/ev-person/snapshot.jpg");
  await expect(dialog.getByText("2 of 3")).toBeVisible();
  await expect(dialog.getByText("Zones entered")).toBeVisible();
  await expect(dialog.getByText("porch")).toBeVisible();
  await expect(dialog.getByText("80% now, 92% at most")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Download snapshot" })).toHaveAttribute(
    "href",
    "/api/events/ev-person/snapshot.jpg",
  );
  await expect(dialog.getByRole("link", { name: "Download clip" })).toHaveAttribute("href", "/api/events/ev-person/clip.mp4");

  // The clip cannot load in the mocked flow, so the failure state with retry shows.
  await expect(dialog.getByText("The clip cannot be played")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();

  // Next is the ongoing car without snapshot; has_clip is false yet the clip
  // player and download are offered, and the honest error comes from the
  // failed video request instead of the has_clip flag.
  await dialog.getByRole("button", { name: "Next event" }).click();
  await expect(dialog.getByText("3 of 3")).toBeVisible();
  await expect(dialog.getByText("No snapshot was kept for this event.")).toBeVisible();
  await expect(dialog.getByText("No clip was kept for this event.")).toHaveCount(0);
  await expect(dialog.locator('video[aria-label="Clip of car on cam1"]')).toHaveAttribute("src", "/api/events/ev-car/clip.mp4");
  await expect(dialog.getByRole("link", { name: "Download clip" })).toHaveAttribute("href", "/api/events/ev-car/clip.mp4");
  await expect(dialog.getByRole("button", { name: "Download snapshot" })).toBeDisabled();
  await expect(dialog.getByText("The clip cannot be played")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Next event" })).toBeDisabled();

  // Previous goes back to the person, then to motion; delete person.
  await dialog.getByRole("button", { name: "Previous event" }).click();
  await expect(dialog.getByText("2 of 3")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete event" }).click();
  await expect(page.getByText("Delete this event?")).toBeVisible();
  await expect(page.getByText("Its recordings stay.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(state.deleteCalls).toHaveLength(0);

  await dialog.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => state.deleteCalls).toEqual(["ev-person"]);
  await expect(dialog).toBeHidden();
  await expect(page.getByText("2 events")).toBeVisible();
  await expect(page.locator("#review-event-ev-person")).toHaveCount(0);
  await expect(page.locator(".review-marker")).toHaveCount(2);
});

test("clip player and download work for has_clip=false events when the clip exists", async ({ page }) => {
  const state = await mockReview(page, { clip: "ok" });
  await page.goto(DAY_ROUTE);
  await page.getByRole("button", { name: /car on cam1/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // Live-like event: has_clip is false but the clip endpoint serves the file.
  const clip = dialog.locator('video[aria-label="Clip of car on cam1"]');
  await expect(clip).toHaveAttribute("src", "/api/events/ev-car/clip.mp4");
  await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
  expect(await clip.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(0.5);
  await expect(dialog.getByText("The clip cannot be played")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Download clip" })).toBeEnabled();
  expect(state.clipCalls).toContain("/api/events/ev-car/clip.mp4");
});

test("open drawer stays fresh when the event changes on reload", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  await page.getByRole("button", { name: /person on cam0/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("80% now, 92% at most")).toBeVisible();

  state.events = state.events.map((e) =>
    e.id === "ev-person" ? { ...e, end_time: null, score: 0.5, top_score: 0.55, entered_zones: ["porch", "drive"] } : e,
  );
  const callsBefore = state.eventsCalls.length;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => state.eventsCalls.length).toBeGreaterThan(callsBefore);
  await expect(dialog.getByText("50% now, 55% at most")).toBeVisible();
  await expect(dialog.getByText("Still going")).toBeVisible();
  await expect(dialog.getByText("Ongoing", { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("drive", { exact: true })).toBeVisible();
  await expect(page.locator("#review-event-ev-person")).toContainText("Ongoing");
});

test("deep links restore filters and the open event, and sync changes back", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await mockReview(page);
  await page.goto(
    `/aerie/#/review?range=day&day=${today}&cameras=cam0&labels=person&zones=porch&q=adult&event=ev-person`,
  );
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("ev-person")).toBeVisible();
  await expect(page.getByLabel("Search events")).toHaveValue("adult");
  await expect(page.getByText("4 filters active")).toBeVisible();
  await expect(page.locator(".review-event-card")).toHaveCount(1);

  // Copy link copies the deep link with the filters and the event.
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByText("Link copied")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("#/review?");
  expect(copied).toContain("event=ev-person");
  expect(copied).toContain("cameras=cam0");

  // Typing updates the hash; closing removes the event but keeps filters.
  await page.getByLabel("Search events").fill("adult2");
  await expect(page.getByText("No events on this day match the filters.")).toBeVisible();
  await expect.poll(() => page.url()).toContain("q=adult2");
  await page.getByLabel("Search events").fill("adult");
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.url()).not.toContain("event=");
  expect(page.url()).toContain("cameras=cam0");

  // Refreshing restores the filtered view from the address bar.
  await page.reload();
  await expect(page.getByLabel("Search events")).toHaveValue("adult");
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  expect(page.url()).toContain("zones=porch");

  // A shared link to an event outside the list fetches it by id; a missing
  // event shows an honest error.
  await mockReview(page, { linked: { "ev-old": { ...person, id: "ev-old", camera: "cam9", start_time: at(1, 0), end_time: at(1, 1) } } });
  await page.goto(`/aerie/#/review?range=day&day=${today}&event=ev-old`);
  await expect(page.getByRole("dialog").getByText("ev-old")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("cam9").first()).toBeVisible();

  await mockReview(page);
  await page.goto(`/aerie/#/review?range=day&day=${today}&event=ev-missing`);
  const missing = page.getByRole("dialog");
  await expect(missing.getByText("The event cannot be read")).toBeVisible();
  await expect(missing.getByText("Event not found.")).toBeVisible();
  await missing.getByRole("button", { name: "Close event details" }).click();
  await expect(page.getByText("The event cannot be read")).toHaveCount(0);
});

test("drawer shows 12-hour times in the configured timezone", async ({ page }) => {
  const config = { ui: { time_format: "12hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
  const utcPerson: ReviewEvent = {
    ...person,
    start_time: Date.UTC(2026, 11, 22, 8, 45, 0) / 1000,
    end_time: Date.UTC(2026, 11, 22, 8, 46, 0) / 1000,
  };
  const state = await mockReview(page, { config, events: [utcPerson] });
  await page.goto("/aerie/#/review?range=day&day=2026-12-22");

  const card = page.getByRole("button", { name: "person on cam0 at 8:45:00 AM" });
  await expect(card).toBeVisible();
  await expect(page.getByText("8:00 AM – 9:00 AM")).toBeVisible();
  await expect(card.getByText("8:45:00 AM")).toBeVisible();
  // The shared timeline uses the configured 12-hour clock too.
  await expect(page.locator(".timeline-tick-label", { hasText: "12:00 PM" })).toBeVisible();
  await expect(page.locator(".timeline-tick-label", { hasText: "24:00" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Event person at 8:45:00 AM" })).toBeVisible();
  const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "12:05 AM");
  await expect(page.locator(".timeline-status")).toContainText("Cursor 12:05:00 AM");
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("12:05:00 AM");
  await expect(page.getByRole("tooltip")).toContainText("12:05 AM");
  const query = new URLSearchParams(state.eventsCalls[0]);
  expect(query.get("after")).toBe(String(Date.UTC(2026, 11, 22, 0, 0, 0) / 1000));
  expect(query.get("before")).toBe(String(Date.UTC(2026, 11, 23, 0, 0, 0) / 1000));
  expect(state.daysCalls[0]).toContain("timezone=UTC");

  await card.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Dec 22, 2026, 8:45:00 AM – Dec 22, 2026, 8:46:00 AM/)).toBeVisible();
});

test("open in playback links to Playback with camera, day and padded start", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await page.getByRole("button", { name: /person on cam0/ }).click();
  const dialog = page.getByRole("dialog");
  const link = dialog.getByRole("link", { name: "Open in playback" });
  await expect(link).toHaveAttribute(
    "href",
    `#/playback?camera=cam0&day=${today}&at=${person.start_time - 4}`,
  );
  await link.click();
  await expect(page).toHaveURL(new RegExp(`#/playback\\?camera=cam0&day=${today}&at=${person.start_time - 4}$`));
});

test("hover plays one muted preview clip and clip badges show for has_clip=false events", async ({ page }) => {
  await mockReview(page, { clip: "ok" });
  await page.goto(DAY_ROUTE);
  // The car reports has_clip false yet shows the clip affordance.
  await expect(page.locator("#review-event-ev-car .review-thumb-badge")).toBeVisible();

  const personCard = page.locator("#review-event-ev-person");
  await personCard.hover();
  const preview = page.getByLabel("Preview of person on cam0");
  await expect(preview).toBeVisible();
  // A short clip from just before the event, capped at 8 seconds.
  const from = person.start_time - 0.5;
  const to = Math.min((person.end_time ?? Infinity) + 0.5, from + 8);
  await expect(preview).toHaveAttribute("src", `/api/cam0/start/${from.toFixed(3)}/end/${to.toFixed(3)}/clip.mp4`);
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
  await expect(preview).toHaveAttribute("data-playing", "true");
  expect(await preview.evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(2);
  expect(await preview.evaluate((v: HTMLVideoElement) => v.muted && v.loop)).toBe(true);
  // The thumbnail stays under the preview.
  await expect(personCard.locator(".review-thumb img")).toHaveCount(1);

  // Hovering another card replaces the preview: only one plays at a time.
  await page.locator("#review-event-ev-motion").hover();
  await expect(page.getByLabel("Preview of motion on cam0")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(page.locator(".review-thumb[data-previewing='true']")).toHaveCount(1);

  await page.mouse.move(4, 4);
  await expect(page.locator(".review-thumb[data-previewing='true']")).toHaveCount(0);
});

test("reduced motion disables hover previews", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockReview(page, { clip: "ok" });
  await page.goto(DAY_ROUTE);
  await page.locator("#review-event-ev-person").hover();
  await page.waitForTimeout(750);
  await expect(page.getByLabel("Preview of person on cam0")).toHaveCount(0);
});

test("multi-select supports Ctrl-click, Ctrl+A, Escape and bulk delete", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  const personCard = page.getByRole("button", { name: /person on cam0/ });
  const motionCard = page.getByRole("button", { name: /motion on cam0/ });
  await expect(personCard).toBeVisible();

  // Ctrl-click selects two cards without opening the drawer.
  await personCard.click({ modifiers: ["ControlOrMeta"] });
  await motionCard.click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Mark reviewed" })).toBeDisabled();
  await expect(page.locator(".review-event-card[data-selected='true']")).toHaveCount(2);

  // Cancelling makes no delete calls; confirming deletes both selected events.
  await page.getByRole("button", { name: "Delete selected" }).click();
  await expect(page.getByText("Delete 2 selected events?")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(state.deleteCalls).toHaveLength(0);
  await page.getByRole("button", { name: "Delete selected" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => state.deleteCalls).toEqual(["ev-person", "ev-motion"]);
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await expect(page.getByRole("toolbar", { name: "Bulk actions" })).toHaveCount(0);

  // Ctrl+A selects all visible events; Escape clears the selection.
  await page.locator(".review-events h4").click();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("toolbar", { name: "Bulk actions" })).toHaveCount(0);
});

test("Motion mode shows per-camera tiles, honest states, controls and playback links", async ({ page }) => {
  await page.clock.install();
  const state = await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.locator(".review-event-card")).toHaveCount(3);
  const mode = page.getByRole("radiogroup", { name: "Review mode" });
  await mode.getByText("Motion").click();

  await expect(page.locator(".review-motion-tile")).toHaveCount(2);
  await expect(page.getByText("No Preview Found")).toHaveCount(2);
  expect(state.motionCalls.some((q) => q.includes("scale=15"))).toBe(true);

  // Seek to the end of the day, then step backwards to the 05:40 motion and
  // then to 03:10; tiles follow the playhead.
  await setRangeValue(page.getByLabel("Seek motion time"), String(at(23, 59, 30)));
  await expect(page.locator(".review-motion-controls")).toContainText("23:59");
  await expect(page.getByRole("button", { name: "Next motion" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous motion" }).click();
  await expect(page.locator(".review-motion-controls")).toContainText("05:40");
  await page.getByRole("button", { name: "Previous motion" }).click();
  await expect(page.locator(".review-motion-controls")).toContainText("03:10");
  await expect(page.getByRole("button", { name: "Next motion" })).toBeEnabled();

  // Play/pause and playback rates are real controls. Playback jumps to the
  // next motion within a fraction of a second, so hold the clock to pause first.
  await page.clock.pauseAt(Date.now() + 5_000);
  await page.getByRole("button", { name: "Play motion" }).click();
  await expect(page.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await page.getByRole("button", { name: "Pause motion" }).click();
  await expect(page.getByRole("button", { name: "Play motion" })).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(page.locator(".review-motion-controls")).toContainText("03:10");
  await page.clock.resume();
  const speed = page.getByRole("radiogroup", { name: "Motion playback speed" });
  await expect(speed.getByText("4×")).toBeVisible();
  await expect(speed.getByText("16×")).toBeVisible();
  await speed.getByText("16×").click();
  await expect(speed.locator(".ant-segmented-item-selected")).toContainText("16×");

  // Motion only keeps the camera with motion in this 30 second segment.
  await page.getByRole("switch", { name: "Motion only" }).click();
  await expect(page.locator(".review-motion-tile")).toHaveCount(1);
  await expect(page.locator('.review-motion-tile[data-camera="cam0"]')).toBeVisible();

  await page.getByRole("button", { name: /Open cam0 in playback at 03:10/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/playback\\?camera=cam0&day=${today}&at=${at(3, 10)}$`));
});

test("Motion mode renders a preview tile when the preview endpoint has a recording", async ({ page }) => {
  await mockReview(page, { previews: "ok" });
  await page.goto(DAY_ROUTE);
  await page.getByRole("radiogroup", { name: "Review mode" }).getByText("Motion").click();
  await expect(page.getByLabel("Preview of cam0", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Preview of cam1", { exact: true })).toBeVisible();
});

test("Motion mode shows an honest empty state when there is no motion", async ({ page }) => {
  await mockReview(page, { empty: true });
  await page.goto(DAY_ROUTE);
  await page.getByRole("radiogroup", { name: "Review mode" }).getByText("Motion").click();
  await expect(page.getByText("No motion data found.")).toBeVisible();
});

test("delete failure keeps the drawer open with an error", async ({ page }) => {
  await mockReview(page, { deleteFails: true });
  await page.goto(DAY_ROUTE);
  await page.getByRole("button", { name: /person on cam0/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Delete event" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog.getByText("The event could not be deleted")).toBeVisible();
  await expect(dialog.getByText("delete failed")).toBeVisible();
  await expect(dialog.getByText("2 of 3")).toBeVisible();
  await expect(page.locator("#review-event-ev-person")).toHaveCount(1);
});

test("empty day shows the motion and event empty states", async ({ page }) => {
  await mockReview(page, { empty: true });
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("No motion was recorded on this day.")).toBeVisible();
  await expect(page.getByText("No events were recorded on this day.")).toBeVisible();
  await expect(page.getByText("0 events")).toBeVisible();
  await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toHaveCount(0);
});

test("reduced motion turns off timeline and selection animations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();

  const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator(".review-selection")).toBeVisible();
  await expect(page.getByText("No events in the selected time range.")).toBeVisible();

  const styles = await page.evaluate(() => {
    const track = document.querySelector(".review-track")!;
    const selection = document.querySelector(".review-selection")!;
    return {
      trackTransition: getComputedStyle(track).transitionDuration,
      selectionAnimation: getComputedStyle(selection).animationName,
      pageAnimation: getComputedStyle(document.querySelector(".page")!).animationName,
    };
  });
  expect(styles.trackTransition).toBe("0s");
  expect(styles.selectionAnimation).toBe("none");
  expect(styles.pageAnimation).toBe("none");
});

test("motion and event errors show alerts without skeletons and can be retried", async ({ page }) => {
  const state = await mockReview(page, { errors: true });
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("The motion cannot be read")).toBeVisible();
  await expect(page.getByText("The events cannot be read")).toBeVisible();
  await expect(page.getByText("events are down")).toBeVisible();
  // REVIEW-6: no skeleton cards under the error state.
  await expect(page.locator(".review-events .ant-skeleton")).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Loading events" })).toHaveCount(0);

  // Once the API recovers, trying again fills the timeline and list.
  state.failing = false;
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText("The events cannot be read")).toHaveCount(0);
});

test("keyboard navigation, recorded-day labels and live regions", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText("3 events")).toHaveAttribute("aria-live", "polite");
  await expect(page.locator(".review-header-card .ant-tag")).toHaveAttribute("aria-live", "polite");

  // Recorded days carry an accessible label in the calendar.
  await page.getByLabel("Pick a day").click();
  await expect(page.getByLabel(`Recordings available on ${today}`)).toBeVisible();
  await page.keyboard.press("Escape");

  // Keyboard-only: Enter opens the drawer, arrows move, Esc closes and focus returns.
  const personCard = page.getByRole("button", { name: /person on cam0/ });
  await personCard.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("2 of 3")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByText("3 of 3")).toBeVisible();
  await dialog.locator('video[aria-label="Clip of car on cam1"]').focus();
  await page.keyboard.press("ArrowLeft");
  await expect(dialog.getByText("3 of 3")).toBeVisible();
  await page.locator(".ant-drawer-body").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(personCard).toBeFocused();
});

test("timeline highlights event spans, zooms, pans and seeks through the minimap", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByRole("button", { name: /person on cam0/ })).toBeVisible();

  // Events are drawn across their whole duration, coloured by label, with an
  // ongoing pattern for the car; the minimap mirrors them.
  const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
  await expect(slider).toBeVisible();
  await expect(page.locator(".review-marker")).toHaveCount(3);
  const personMarker = page.locator('.review-marker[data-label="person"]');
  await expect(personMarker).toBeVisible();
  const personBox = (await personMarker.boundingBox())!;
  const carMarker = page.locator('.review-marker[data-label="car"]');
  await expect(carMarker).toHaveAttribute("data-ongoing", "true");
  const carBox = (await carMarker.boundingBox())!;
  expect(carBox.width).toBeGreaterThan(personBox.width);
  await expect(page.locator(".timeline-legend")).toContainText("Motion");
  await expect(page.locator(".timeline-legend")).toContainText("Event");
  await expect(page.locator(".timeline-legend")).toContainText("person");
  await expect(page.locator(".timeline-minimap-event")).toHaveCount(3);
  await expect(page.getByTestId("timeline-viewport")).toBeVisible();

  // Hovering the person span shows its label, duration, score and zones.
  await page.mouse.move(personBox.x + personBox.width / 2, personBox.y + personBox.height / 2);
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("person · adult · cam0");
  await expect(tip).toContainText("score 92%");
  await expect(tip).toContainText("zones porch");
  await expect(tip).toContainText("Click to jump to the event");
  const sliderBox = (await slider.boundingBox())!;
  await page.mouse.move(sliderBox.x + 2, sliderBox.y - 24);
  await expect(page.getByRole("tooltip")).toBeHidden();

  // Zoom in to the one hour window: minute ticks replace hour ticks and the
  // minimap viewport shrinks. Panning moves the visible window.
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  await zoomIn.click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("6h");
  await expect(page.locator(".review-bar")).toHaveCount(72);
  await zoomIn.click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("1h");
  await expect(page.locator(".review-bar")).toHaveCount(12);
  await expect(page.locator(".timeline-view-range")).toHaveText("11:30 – 12:30");
  await expect(page.getByText("11:45", { exact: true })).toBeVisible();
  await expect(zoomIn).toBeDisabled();
  const minimap = page.locator(".timeline-minimap");
  const minimapBox = (await minimap.boundingBox())!;
  const viewport = page.getByTestId("timeline-viewport");
  await expect.poll(async () => (await viewport.boundingBox())!.width).toBeLessThan(minimapBox.width * 0.1);
  await page.getByRole("button", { name: "Pan later" }).click();
  await expect(page.locator(".timeline-view-range")).toHaveText("11:45 – 12:45");
  await page.getByRole("button", { name: "Pan earlier" }).click();
  await expect(page.locator(".timeline-view-range")).toHaveText("11:30 – 12:30");

  // Clicking the minimap inside the 03:15 bin centers the zoomed view there
  // and selects that bin, filtering the cards to the person event.
  const dayStart = at(0, 0);
  const mmBox = (await minimap.boundingBox())!;
  await page.mouse.click(mmBox.x + ((at(3, 17, 30) - dayStart) / DAY) * mmBox.width, mmBox.y + mmBox.height / 2);
  await expect(page.locator(".timeline-view-range")).toContainText("03:");
  await expect(page.getByText("03:15 – 03:20").first()).toBeVisible();
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await expect(page.locator("#review-event-ev-person")).toBeVisible();
  await expect(page.locator(".review-selection")).toBeVisible();

  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
  await expect(page.locator(".review-bar")).toHaveCount(288);
  await expect(page.getByTestId("timeline-viewport")).toBeVisible();
  await page.locator('[aria-label="Clear time selection"]').click();
  await expect(page.locator(".review-event-card")).toHaveCount(3);
});

test("timeline handlebar drags to seek and the keyboard selects, jumps and clears", async ({ page }) => {
  await mockReview(page);
  await page.goto(DAY_ROUTE);
  await expect(page.getByRole("button", { name: /person on cam0/ })).toBeVisible();
  const slider = page.locator(".review-track");
  const box = (await slider.boundingBox())!;

  // Click the middle of a bin to place the playhead at 03:12:30, then drag
  // its handlebar into the 03:15–03:20 bin. The live time pill updates and
  // release seeks and selects that bin.
  await page.mouse.click(xAt(box, at(3, 12, 30)), box.y + 30);
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("03:12:30");
  // Selecting adds the selection chip; read the track and handle again at
  // their current position before dragging.
  const box2 = (await slider.boundingBox())!;
  const handle = page.locator(".timeline-handlebar");
  const handleBox = (await handle.boundingBox())!;
  // Grab the knob about a pixel left of centre so the 5 minute drag clears
  // the 3px threshold on this track width and stays in the 03:15–03:20 bin.
  await page.mouse.move(handleBox.x + 11, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(xAt(box2, at(3, 17, 30)), handleBox.y + handleBox.height / 2, { steps: 6 });
  await expect(page.locator(".timeline-cursor-pill")).toHaveText(/^03:1[7-9]:\d\d$/);
  await page.mouse.up();
  await expect(page.getByText("03:15 – 03:20").first()).toBeVisible();
  await expect(page.locator(".review-event-card")).toHaveCount(1);
  await page.locator('[aria-label="Clear time selection"]').click();
  await expect(page.locator(".review-event-card")).toHaveCount(3);

  // Keyboard: move the cursor, Enter selects a bin, Escape clears it.
  await slider.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", "600");
  await page.keyboard.press("Enter");
  await expect(page.getByText("00:10 – 00:15").first()).toBeVisible();
  await expect(page.getByText("No events in the selected time range.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".review-selection")).toHaveCount(0);
  await expect(page.locator(".review-event-card")).toHaveCount(3);

  // Keyboard Enter near an event jumps to its card and highlights it.
  await page.keyboard.press("Home");
  for (let i = 0; i < 38; i++) await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", String(3 * 3600 + 600));
  await page.keyboard.press("Enter");
  await expect(page.locator("#review-event-ev-motion")).toHaveAttribute("data-active", "true");
});

test.describe("Review on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("filters live in a sheet while the timeline and first card stay above the fold", async ({ page }) => {
    await mockReview(page);
    await page.goto(DAY_ROUTE);

    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toBeVisible();
    await expect(page.locator(".review-marker")).toHaveCount(3);
    await expect(page.getByRole("button", { name: /motion on cam0/ })).toBeVisible();

    // Search is on the compact row, selects are inside the filter sheet.
    await expect(page.getByLabel("Search events")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Filter by camera" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
    const fold = await page.evaluate(() => {
      const heading = document.querySelector(".review-events h4")!.getBoundingClientRect();
      const firstCard = document.querySelector(".review-event-card")!.getBoundingClientRect();
      const timeline = document.querySelector(".review-timeline-card")!.getBoundingClientRect();
      return {
        headingTop: heading.top,
        cardTop: firstCard.top,
        timelineBottom: timeline.bottom,
        innerHeight: window.innerHeight,
      };
    });
    expect(fold.headingTop).toBeLessThan(fold.innerHeight);
    expect(fold.cardTop).toBeLessThan(fold.innerHeight);
    expect(fold.timelineBottom).toBeLessThan(fold.innerHeight);

    // Open the filter sheet, pick cam1, close with Done and clear filters.
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("combobox", { name: "Filter by camera" }).click();
    await page.locator('.ant-select-item-option[title="cam1"]').click();
    await expect(page.locator(".review-event-card")).toHaveCount(1);
    await expect(page.locator("#review-event-ev-car")).toBeVisible();
    await expect(page.getByRole("button", { name: "Filters, 1 filter active" })).toBeVisible();
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.locator(".review-event-card")).toHaveCount(3);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("timeline, cards and the drawer fit a 390px screen", async ({ page }) => {
    await mockReview(page);
    await page.goto(DAY_ROUTE);

    // Selecting a range works by touch-style pointer drag too, then clear.
    const slider = page.locator(".review-track");
    const box = (await slider.boundingBox())!;
    await page.mouse.move(xAt(box, at(3, 0)), box.y + 30);
    await page.mouse.down();
    await page.mouse.move(xAt(box, at(3, 30)), box.y + 30, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByText("2 of 3 events")).toBeVisible();

    // Open the drawer: it fills the phone width and keeps controls usable.
    await page.getByRole("button", { name: /person on cam0/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const drawerBox = (await dialog.boundingBox())!;
    expect(drawerBox.width).toBeGreaterThanOrEqual(380);
    await expect(dialog.getByAltText("Snapshot of person on cam0")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Download snapshot" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Download clip" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Previous event" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Next event" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete event" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Open in playback" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("Motion mode tiles and controls stay usable at 390px", async ({ page }) => {
    await mockReview(page);
    await page.goto(DAY_ROUTE);
    await page.getByRole("radiogroup", { name: "Review mode" }).getByText("Motion").click();
    await expect(page.locator(".review-motion-tile")).toHaveCount(2);
    await expect(page.getByText("No Preview Found")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Previous motion" })).toBeVisible();
    await expect(page.getByRole("slider", { name: /Motion timeline/i }).or(page.getByRole("slider", { name: /timeline/i })).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("timeline spans, zoom, pan, minimap and the seek handlebar stay usable at 390px", async ({ page }) => {
    await mockReview(page);
    await page.goto(DAY_ROUTE);
    await expect(page.getByRole("button", { name: /person on cam0/ })).toBeVisible();
    const slider = page.locator(".review-track");
    await expect(slider).toBeVisible();
    await expect(page.locator(".review-marker")).toHaveCount(3);
    await expect(page.locator(".timeline-minimap")).toBeVisible();
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();

    // Zooming keeps the minimap viewport in sync with the visible window.
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("6h");
    const minimap = page.locator(".timeline-minimap");
    const minimapBox = (await minimap.boundingBox())!;
    await expect
      .poll(async () => (await page.getByTestId("timeline-viewport").boundingBox())!.width)
      .toBeLessThan(minimapBox.width * 0.4);
    await page.getByRole("button", { name: "Reset zoom" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");

    // Dragging a range at phone width filters the list without needing any
    // precise bin taps; the timeline still shows every event span.
    const box = (await slider.boundingBox())!;
    const y = box.y + 30;
    await page.mouse.move(xAt(box, at(2, 0)), y);
    await page.mouse.down();
    await page.mouse.move(xAt(box, at(5, 0)), y, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".review-selection")).toBeVisible();
    await expect(page.locator(".review-event-card")).toHaveCount(2);
    await expect(page.getByText("2 of 3 events")).toBeVisible();
    await expect(page.locator(".review-marker")).toHaveCount(3);

    // The handlebar is draggable on a phone too: drag it to a quiet 04:00
    // window to show the empty selection state, then clear it.
    const handle = (await page.locator(".timeline-handlebar").boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 8);
    await page.mouse.down();
    await page.mouse.move(xAt(box, at(4, 0)), handle.y + 8, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("No events in the selected time range.")).toBeVisible();
    await page.getByRole("button", { name: "Clear selection" }).click();
    await expect(page.locator(".review-event-card")).toHaveCount(3);
    await expect(page.locator(".review-selection")).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe("Review Round 3 rolling window and timeline", () => {
  test.use({ timezoneId: "UTC" });

  test("keeps zoom, visible window and playhead across the 30 second rolling tick", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utc = (h: number, m: number, s = 0) => Math.floor(Date.UTC(2026, 11, 22, h, m, s) / 1000);
    const state = await mockReview(page, {
      config,
      events: [
        { ...motion, id: "ev-motion", start_time: utc(3, 10), end_time: utc(3, 12) },
        { ...person, id: "ev-person", start_time: utc(3, 15), end_time: utc(3, 20) },
      ],
      motionBins: [{ start_time: utc(3, 10), motion: 60, camera: "cam0" }],
    });
    await page.goto("/aerie/#/review");
    await expect(page.locator(".review-event-card").first()).toBeVisible();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("1h");
    await expect(page.locator(".timeline-view-range")).toHaveText("03:00 – 04:00");
    const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "03:05");
    await expect(page.locator(".timeline-playhead")).toBeVisible();

    const callsBefore = state.eventsCalls.length;
    await page.clock.fastForward(31000);
    await expect.poll(() => state.eventsCalls.length).toBeGreaterThan(callsBefore);
    await expect
      .poll(() => {
        const q = new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]);
        return Number(q.get("before"));
      })
      .toBe(utc(15, 30, 31));
    await expect(page.locator(".timeline-zoom-level")).toHaveText("1h");
    await expect(page.locator(".timeline-view-range")).toHaveText("03:00 – 04:00");
    await expect(slider).toHaveAttribute("aria-valuetext", "03:05");
    await expect(page.locator(".timeline-playhead")).toBeVisible();

    // A real range change still resets zoom and the playhead.
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
    await expect(page.locator(".timeline-view-range")).toHaveCount(0);
    await expect(page.locator(".timeline-playhead")).toHaveCount(0);
  });

  test("labels rolling ticks on real local hours and shows the actual end time", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:31Z") });
    await mockReview(page, {
      config,
      events: [],
      motionBins: [{ start_time: Date.UTC(2026, 11, 22, 15, 25) / 1000, motion: 60, camera: "cam0" }],
    });
    await page.goto("/aerie/#/review");
    await expect(page.locator(".timeline-tick-label").first()).toBeVisible();
    const labels = await page.locator(".timeline-tick-label").allInnerTexts();
    expect(labels[0]).toBe("16:00");
    expect(labels[labels.length - 1]).toBe("15:30");
    expect(labels).not.toContain("24:00");
    for (const label of [
      "16:00",
      "18:00",
      "20:00",
      "22:00",
      "00:00",
      "02:00",
      "04:00",
      "06:00",
      "08:00",
      "10:00",
      "12:00",
      "14:00",
      "15:30",
    ]) {
      expect(labels).toContain(label);
    }
  });

  test("draws rolling-window motion bins at their real time span", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:31Z") });
    const from = Date.UTC(2026, 11, 21, 15, 30, 31) / 1000;
    const before = Date.UTC(2026, 11, 22, 15, 30, 31) / 1000;
    const binStart = Date.UTC(2026, 11, 22, 15, 25, 0) / 1000;
    await mockReview(page, {
      config,
      events: [],
      motionBins: [
        { start_time: binStart, motion: 80, camera: "cam0" },
        { start_time: binStart + 300, motion: 90, camera: "cam1" },
      ],
    });
    await page.goto("/aerie/#/review");
    const track = page.locator(".timeline-track");
    await expect(track).toBeVisible();
    await expect(page.locator(".timeline-tick-label").last()).toHaveText("15:30");
    const active = page.locator('.timeline-bar[data-motion="true"]');
    await expect(active).toHaveCount(2);
    const box = (await track.boundingBox())!;
    const barBox = (await active.first().boundingBox())!;
    const expectedLeft = box.x + ((binStart - from) / (before - from)) * box.width;
    expect(Math.abs(barBox.x - expectedLeft)).toBeLessThan(2);
    expect(Math.abs(barBox.width - (300 / (before - from)) * box.width)).toBeLessThan(2);
    await page.mouse.move(box.x + ((binStart + 150 - from) / (before - from)) * box.width, box.y + 50);
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("15:25 – 15:30");
    await expect(tip).toContainText("motion on cam0");
  });

  test("keyboard arrows after zoom stay inside the visible window", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utc = (h: number, m: number) => Math.floor(Date.UTC(2026, 11, 22, h, m, 0) / 1000);
    await mockReview(page, {
      config,
      events: [
        { ...motion, id: "ev-motion", start_time: utc(3, 10), end_time: utc(3, 12) },
        { ...person, id: "ev-person", start_time: utc(3, 15), end_time: utc(3, 20) },
      ],
      motionBins: [{ start_time: utc(3, 10), motion: 60, camera: "cam0" }],
    });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await expect(page.locator(".review-event-card").first()).toBeVisible();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".timeline-view-range")).toHaveText("11:30 – 12:30");
    const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "11:35");
    await expect(slider).toHaveAttribute("aria-valuenow", String(11 * 3600 + 35 * 60));
    await expect(page.locator(".timeline-playhead")).toBeVisible();
    await expect(page.locator(".timeline-status")).toContainText("Cursor 11:35:00");
    // The mouse still rests on "Zoom in", whose own tooltip may be open too.
    const tip = page.locator(".timeline-tooltip");
    await expect(tip).toContainText("11:35");
    await expect(tip).toContainText("Enter selects 11:35 – 11:40");
    await page.keyboard.press("Enter");
    await expect(page.getByText("11:35 – 11:40").first()).toBeVisible();
    await expect(page.locator(".review-selection")).toBeVisible();
    await expect(page.locator(".timeline-view-range")).toHaveText("11:30 – 12:30");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "12:35");
    await expect(page.locator(".timeline-view-range")).toHaveText("12:05 – 13:05");
    await expect(page.locator(".timeline-playhead")).toBeVisible();
  });

  test("delete confirmation stays bound to its event under arrow keys", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utc = (h: number, m: number) => Math.floor(Date.UTC(2026, 11, 22, h, m, 0) / 1000);
    const state = await mockReview(page, {
      config,
      events: [
        { ...person, id: "ev-person", start_time: utc(3, 10), end_time: utc(3, 15) },
        { ...motion, id: "ev-motion", start_time: utc(3, 20), end_time: utc(3, 22) },
        { ...car, id: "ev-car", start_time: utc(13, 20) },
      ],
    });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await page.getByRole("button", { name: /person on cam0/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    await dialog.getByRole("button", { name: "Delete event" }).click();
    await expect(page.getByText("Delete this event?")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect.poll(() => state.deleteCalls).toEqual(["ev-person"]);
    await expect(dialog).toBeHidden();

    // Navigating to another event closes an open confirmation instead.
    await page.getByRole("button", { name: /motion on cam0/ }).click();
    const dialog2 = page.getByRole("dialog");
    await expect(dialog2.getByText("1 of 2")).toBeVisible();
    await dialog2.getByRole("button", { name: "Delete event" }).click();
    await expect(page.getByText("Delete this event?")).toBeVisible();
    await dialog2.getByRole("button", { name: "Next event" }).click();
    await expect(dialog2.getByText("2 of 2")).toBeVisible();
    await expect(page.getByText("Delete this event?")).toBeHidden();
    await page.keyboard.press("ArrowLeft");
    await expect(dialog2.getByText("1 of 2")).toBeVisible();
  });

  test("loads a deep-linked event even when the events list fails", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utcPerson = {
      ...person,
      start_time: Date.UTC(2026, 11, 22, 3, 15, 0) / 1000,
      end_time: Date.UTC(2026, 11, 22, 3, 20, 0) / 1000,
    };
    await mockReview(page, {
      config,
      events: [utcPerson],
      linked: { "ev-linked": { ...utcPerson, id: "ev-linked", camera: "cam9" } },
      errors: true,
    });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22&event=ev-linked");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("ev-linked")).toBeVisible();
    await expect(dialog.getByText("cam9").first()).toBeVisible();
    await expect(dialog.getByRole("status", { name: "Loading event" })).toHaveCount(0);
    await expect(page.getByText("The events cannot be read")).toBeVisible();

    await page.goto("/aerie/#/review?range=day&day=2026-12-22&event=ev-missing");
    await expect(dialog.getByText("The event cannot be read")).toBeVisible();
    await expect(dialog.getByText("Event not found.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close event details" })).toBeVisible();
    await expect(dialog.getByRole("status", { name: "Loading event" })).toHaveCount(0);
  });

  test("gives same-hour Last 24 Hours groups distinct day headings and aria labels", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:31Z") });
    const utc = (d: number, h: number, m: number, s = 0) => Math.floor(Date.UTC(2026, 11, d, h, m, s) / 1000);
    await mockReview(page, {
      config,
      events: [
        { ...person, id: "ev-today", start_time: utc(22, 15, 5), end_time: utc(22, 15, 40) },
        { ...person, id: "ev-yesterday", start_time: utc(21, 15, 40), end_time: utc(21, 16, 10) },
      ],
      motionBins: [],
    });
    await page.goto("/aerie/#/review");
    const groups = page.locator('.review-events [role="group"]');
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveAttribute("aria-label", "Events from Today 15:00");
    await expect(groups.nth(1)).toHaveAttribute("aria-label", "Events from Yesterday 15:00");
    await expect(groups.nth(0).locator("h5")).toHaveText("Today 15:00 – 16:00");
    await expect(groups.nth(1).locator("h5")).toHaveText("Yesterday 15:00 – 16:00");
  });

  test("keeps Today on the node date when the node timezone is behind the browser", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-22T02:00:00Z") });
    const config = { ui: { time_format: "24hour", timezone: "America/Los_Angeles" }, cameras: {}, camera_groups: {}, zones: {} };
    const state = await mockReview(page, { config, events: [] });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await expect(page.getByText("Tuesday, December 22, 2026")).toBeVisible();
    await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
    const todayButton = page.getByRole("button", { name: "Today" });
    await expect(todayButton).toBeEnabled();
    await page.getByLabel("Pick a day").click();
    await expect(page.locator(".review-calendar-day--today")).toHaveText("21");
    await page.keyboard.press("Escape");
    await todayButton.click();
    await expect(page.getByText("Monday, December 21, 2026")).toBeVisible();
    await expect
      .poll(() => new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]).get("after"))
      .toBe(String(Date.UTC(2026, 11, 21, 8, 0, 0) / 1000));
  });
});

test.describe("Review Round 3 with the browser timezone different from the node", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("renders the UTC day, its ticks, labels and status in the configured timezone", async ({ page }) => {
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utc = (h: number, m: number) => Math.floor(Date.UTC(2026, 11, 22, h, m, 0) / 1000);
    await mockReview(page, {
      config,
      events: [
        { ...motion, id: "ev-motion", start_time: utc(3, 10), end_time: utc(3, 12) },
        { ...person, id: "ev-person", start_time: utc(3, 15), end_time: utc(3, 20) },
      ],
      motionBins: [{ start_time: utc(3, 10), motion: 60, camera: "cam0" }],
    });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await expect(page.getByRole("button", { name: "person on cam0 at 03:15:00" })).toBeVisible();
    const labels = await page.locator(".timeline-tick-label").allInnerTexts();
    expect(labels).toEqual([
      "00:00",
      "02:00",
      "04:00",
      "06:00",
      "08:00",
      "10:00",
      "12:00",
      "14:00",
      "16:00",
      "18:00",
      "20:00",
      "22:00",
      "24:00",
    ]);
    await expect(page.getByRole("button", { name: "Event person at 03:15:00" })).toBeVisible();
    const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "00:05");
    await expect(page.locator(".timeline-status")).toContainText("Cursor 00:05:00");
  });

  test("shows the configured 12-hour UTC clock on the timeline when the browser is in Los Angeles", async ({ page }) => {
    const config = { ui: { time_format: "12hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    await page.clock.install({ time: new Date("2026-12-22T15:30:00Z") });
    const utcPerson = {
      ...person,
      start_time: Date.UTC(2026, 11, 22, 8, 45, 0) / 1000,
      end_time: Date.UTC(2026, 11, 22, 8, 46, 0) / 1000,
    };
    await mockReview(page, {
      config,
      events: [utcPerson],
      motionBins: [{ start_time: Date.UTC(2026, 11, 22, 8, 40, 0) / 1000, motion: 60, camera: "cam0" }],
    });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await expect(page.getByRole("button", { name: "person on cam0 at 8:45:00 AM" })).toBeVisible();
    const labels = await page.locator(".timeline-tick-label").allInnerTexts();
    expect(labels).toContain("8:00 AM");
    expect(labels).toContain("12:00 PM");
    expect(labels).not.toContain("24:00");
    await expect(page.getByRole("button", { name: "Event person at 8:45:00 AM" })).toBeVisible();
    const slider = page.getByRole("slider", { name: /Motion and events timeline/i });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "12:05 AM");
    await expect(page.locator(".timeline-status")).toContainText("Cursor 12:05:00 AM");
    await expect(page.getByRole("tooltip")).toContainText("12:05 AM");
  });

  test("uses the node's today for Today, Next day and the calendar", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-22T01:30:00Z") });
    const config = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    const state = await mockReview(page, { config, events: [] });
    await page.goto("/aerie/#/review?range=day&day=2026-12-22");
    await expect(page.getByText("Tuesday, December 22, 2026")).toBeVisible();
    await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Pick a day").click();
    await expect(page.locator(".review-calendar-day--today")).toHaveText("22");
    await expect(page.locator(".review-calendar-day--today")).toHaveAttribute("aria-current", "date");
    await expect(page.locator(".ant-picker-dropdown .ant-picker-today-btn")).toHaveCount(0);
    await expect(
      page.locator(".ant-picker-dropdown .ant-picker-cell-in-view").filter({ hasText: /^23$/ }),
    ).toHaveClass(/ant-picker-cell-disabled/);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page.getByText("Monday, December 21, 2026")).toBeVisible();
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page.getByText("Tuesday, December 22, 2026")).toBeVisible();
    const last = new URLSearchParams(state.eventsCalls[state.eventsCalls.length - 1]);
    expect(last.get("after")).toBe(String(Date.UTC(2026, 11, 22) / 1000));
    expect(last.get("before")).toBe(String(Date.UTC(2026, 11, 23) / 1000));
  });
});
