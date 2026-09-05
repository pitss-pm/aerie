// Review: the day timeline, filters, event cards, detail drawer and mobile layout.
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

type MockOptions = { empty?: boolean; errors?: boolean; deleteFails?: boolean };

async function mockReview(page: Page, options: MockOptions = {}) {
  const state = {
    events: options.empty ? [] : [person, motion, car],
    eventsCalls: [] as string[],
    deleteCalls: [] as string[],
    failing: !!options.errors,
  };
  await page.route(/\/api\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === "/api/cameras") {
      return route.fulfill({ json: options.empty ? [] : [{ name: "cam0", running_here: true }, { name: "cam1", running_here: true }] });
    }
    if (path === "/api/labels") return route.fulfill({ json: options.empty ? [] : ["person", "car", "motion"] });
    if (path === "/api/recordings/summary") return route.fulfill({ json: { [today]: true } });
    if (path === "/api/review/activity/motion") {
      if (state.failing) return route.fulfill({ status: 500, json: { message: "motion is down" } });
      return route.fulfill({ json: options.empty ? [] : bins });
    }
    if (path === "/api/events" && method === "GET") {
      state.eventsCalls.push(url.search);
      if (state.failing) return route.fulfill({ status: 500, json: { message: "events are down" } });
      return route.fulfill({ json: state.events });
    }
    if (/^\/api\/events\/[^/]+\/(thumbnail|snapshot)\.jpg$/.test(path)) {
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    }
    if (/^\/api\/events\/[^/]+\/clip\.mp4$/.test(path)) {
      // The mocked flows do not carry video; the drawer shows its clip failure state.
      return route.fulfill({ status: 404, json: { message: "No clip" } });
    }
    if (/^\/api\/events\/[^/]+$/.test(path) && method === "DELETE") {
      const id = path.split("/").pop()!;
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

test("day view shows the motion timeline, event markers and event cards", async ({ page }) => {
  await mockReview(page);
  await page.goto("/aerie/#/review");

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
  await page.goto("/aerie/#/review");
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

test("day navigation asks for another day and returns to today", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto("/aerie/#/review");
  await expect(page.getByText(dayTitle(now))).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
  expect(state.eventsCalls.some((q) => q.includes(`after=${dayStart}`))).toBe(true);

  const yesterdayStart = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime() / 1000);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByText(dayTitle(yesterday))).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toBeEnabled();
  await expect.poll(() => state.eventsCalls.some((q) => q.includes(`after=${yesterdayStart}`))).toBe(true);

  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.getByText(dayTitle(now))).toBeVisible();
  await page.getByRole("button", { name: "Previous day" }).click();
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByText(dayTitle(now))).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
});

test("event drawer shows snapshot, metadata, downloads, navigation and delete", async ({ page }) => {
  const state = await mockReview(page);
  await page.goto("/aerie/#/review");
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

  // Next is the ongoing car without snapshot or clip.
  await dialog.getByRole("button", { name: "Next event" }).click();
  await expect(dialog.getByText("3 of 3")).toBeVisible();
  await expect(dialog.getByText("No snapshot was kept for this event.")).toBeVisible();
  await expect(dialog.getByText("No clip was kept for this event.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Download snapshot" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Download clip" })).toBeDisabled();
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

test("delete failure keeps the drawer open with an error", async ({ page }) => {
  await mockReview(page, { deleteFails: true });
  await page.goto("/aerie/#/review");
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
  await page.goto("/aerie/#/review");
  await expect(page.getByText("No motion was recorded on this day.")).toBeVisible();
  await expect(page.getByText("No events were recorded on this day.")).toBeVisible();
  await expect(page.getByText("0 events")).toBeVisible();
  await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toHaveCount(0);
});

test("reduced motion turns off timeline and selection animations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockReview(page);
  await page.goto("/aerie/#/review");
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

test("motion and event errors show alerts that can be retried", async ({ page }) => {
  const state = await mockReview(page, { errors: true });
  await page.goto("/aerie/#/review");
  await expect(page.getByText("The motion cannot be read")).toBeVisible();
  await expect(page.getByText("The events cannot be read")).toBeVisible();
  await expect(page.getByText("events are down")).toBeVisible();

  // Once the API recovers, trying again fills the timeline and list.
  state.failing = false;
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByText("3 events")).toBeVisible();
  await expect(page.getByText("The events cannot be read")).toHaveCount(0);
});

test("timeline highlights event spans, zooms, pans and seeks through the minimap", async ({ page }) => {
  await mockReview(page);
  await page.goto("/aerie/#/review");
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
  const zoomedViewport = (await viewport.boundingBox())!;
  expect(zoomedViewport.width).toBeLessThan(minimapBox.width * 0.1);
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
  await page.goto("/aerie/#/review");
  await expect(page.getByRole("button", { name: /person on cam0/ })).toBeVisible();
  const slider = page.locator(".review-track");
  const box = (await slider.boundingBox())!;

  // Click the middle of a bin to place the playhead at 03:12:30, then drag
  // its handlebar into the 03:15–03:20 bin. The live time pill updates and
  // release seeks and selects that bin.
  await page.mouse.click(xAt(box, at(3, 12, 30)), box.y + 30);
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("03:12:30");
  const handle = page.locator(".timeline-handlebar");
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(xAt(box, at(3, 17, 30)), handleBox.y + handleBox.height / 2, { steps: 6 });
  await expect(page.locator(".timeline-cursor-pill")).toHaveText(/^03:1[5-9]:\d\d$/);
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

  test("timeline, filters, cards and the drawer fit a 390px screen", async ({ page }) => {
    await mockReview(page);
    await page.goto("/aerie/#/review");

    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(page.getByRole("slider", { name: /Motion and events timeline/i })).toBeVisible();
    await expect(page.locator(".review-marker")).toHaveCount(3);
    await expect(page.getByRole("button", { name: /motion on cam0/ })).toBeVisible();

    // Filters stack without horizontal overflow.
    const search = page.getByLabel("Search events");
    await expect(search).toBeVisible();
    const searchBox = (await page.locator(".review-search").boundingBox())!;
    expect(searchBox.width).toBeGreaterThan(300);
    expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(390);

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
    // The gallery has no unit toggle.
  });

  test("timeline spans, zoom, pan, minimap and the seek handlebar stay usable at 390px", async ({ page }) => {
    await mockReview(page);
    await page.goto("/aerie/#/review");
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
    const viewportBox = (await page.getByTestId("timeline-viewport").boundingBox())!;
    expect(viewportBox.width).toBeLessThan(minimapBox.width * 0.4);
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
