// Events: the table headers and empty state against the real container, then
// populated workflows with deterministic API answers (filters, sorting,
// paging, detail drawer, downloads, delete, errors, deep links and phones).
import { expect, test, type Page } from "@playwright/test";

test("Events shows the table headers and the empty state", async ({ page }) => {
  await page.goto("/aerie/#/events");

  const head = page.locator(".ant-table-thead");
  for (const name of ["Time", "Picture", "Camera", "Label", "Score", "State"]) {
    await expect(head.locator("th", { hasText: name })).toBeVisible();
  }

  const placeholder = page.locator(".ant-table-placeholder");
  await expect(placeholder).toBeVisible();
  await expect(placeholder.locator(".ant-empty-description")).toHaveText("No data");
});

type EventItem = {
  id: string;
  camera: string;
  label: string;
  sub_label?: string | null;
  start_time: number;
  end_time?: number | null;
  score: number;
  top_score: number;
  stationary: boolean;
  box: [number, number, number, number];
  zones: string[];
  entered_zones: string[];
  has_clip: boolean;
  has_snapshot: boolean;
};

const person: EventItem = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: "adult",
  start_time: 1_700_000_000,
  end_time: 1_700_000_065,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [10, 20, 110, 140],
  zones: ["porch"],
  entered_zones: ["porch", "driveway"],
  has_clip: true,
  has_snapshot: true,
};

const car: EventItem = {
  id: "ev-2",
  camera: "garage",
  label: "car",
  sub_label: null,
  start_time: 1_700_000_100,
  end_time: null,
  score: 0.7,
  top_score: 0.75,
  stationary: false,
  box: [0, 0, 50, 50],
  zones: [],
  entered_zones: [],
  has_clip: false,
  has_snapshot: false,
};

const van: EventItem = {
  id: "ev-3",
  camera: "front",
  label: "car",
  sub_label: "delivery",
  start_time: 1_700_000_050,
  end_time: 1_700_000_060,
  score: 0.81,
  top_score: 0.85,
  stationary: true,
  box: [5, 5, 40, 40],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

// A small stand-in picture so thumbnails and snapshots load in tests.
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">' +
  '<rect width="640" height="360" fill="#1f2937"/>' +
  '<circle cx="470" cy="105" r="58" fill="#14b8a6" opacity=".55"/>' +
  '<rect x="66" y="180" width="140" height="150" rx="18" fill="#f59e0b"/>' +
  '<rect x="240" y="210" width="210" height="120" rx="12" fill="#38bdf8" opacity=".5"/>' +
  "</svg>";

type MockOptions = {
  events: EventItem[];
  extraEvents?: Record<string, EventItem>;
  failFirst?: boolean;
  deleteFails?: boolean;
};

async function mockEvents(page: Page, options: MockOptions) {
  let list = [...options.events];
  let listCalls = 0;
  const listUrls: string[] = [];
  const detailUrls: string[] = [];
  const deleteUrls: string[] = [];

  await page.route("**/api/cameras", (route) =>
    route.fulfill({
      json: [
        { name: "front", running_here: true },
        { name: "garage", running_here: true },
      ],
    }),
  );
  await page.route("**/api/labels", (route) => route.fulfill({ json: ["person", "car"] }));
  await page.route("**/api/config", (route) =>
    route.fulfill({ json: { cameras: { front: { zones: { porch: {}, driveway: {} } }, garage: { zones: {} } } } }),
  );
  await page.route("**/api/events/*/thumbnail.jpg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await page.route("**/api/events/*/snapshot.jpg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await page.route("**/api/events/*/clip.mp4", (route) =>
    route.fulfill({ status: 200, contentType: "video/mp4", body: "" }),
  );

  await page.route("**/api/events/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (request.method() === "DELETE") {
      deleteUrls.push(url.pathname);
      if (options.deleteFails) return route.fulfill({ status: 500, json: { message: "the event is locked" } });
      list = list.filter((e) => e.id !== id);
      return route.fulfill({ json: { success: true, message: `Event ${id} deleted` } });
    }
    detailUrls.push(url.pathname);
    const found = list.find((e) => e.id === id) ?? options.extraEvents?.[id];
    if (!found) return route.fulfill({ status: 404, json: { message: "Event not found." } });
    return route.fulfill({ json: found });
  });

  await page.route(/\/api\/events(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    listUrls.push(url.pathname + url.search);
    if (options.failFirst && listCalls === 0) {
      listCalls++;
      return route.fulfill({ status: 500, json: { message: "events are down" } });
    }
    listCalls++;
    const split = (v: string | null) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
    const cameras = split(url.searchParams.get("cameras"));
    const labels = split(url.searchParams.get("labels"));
    const zones = split(url.searchParams.get("zones"));
    const after = Number(url.searchParams.get("after") ?? 0);
    const before = Number(url.searchParams.get("before") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 100) || 100;
    const out = list
      .filter(
        (e) =>
          (cameras.length === 0 || cameras.includes(e.camera)) &&
          (labels.length === 0 || labels.includes(e.label)) &&
          (zones.length === 0 || zones.some((z) => e.entered_zones.includes(z))) &&
          (!(after > 0) || e.start_time >= after) &&
          (!(before > 0) || e.start_time <= before),
      )
      .sort((a, b) => b.start_time - a.start_time)
      .slice(0, limit);
    return route.fulfill({ json: out });
  });

  return { listUrls, detailUrls, deleteUrls };
}

async function pickOption(page: Page, combobox: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page
    .locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option")
    .filter({ hasText: option })
    .first()
    .click();
}

function row(page: Page, text: string) {
  return page.locator(".ant-table-tbody tr.ant-table-row").filter({ hasText: text });
}

test("lists events, filters by camera and label, keeps the filter in the URL and clears it", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car, van] });
  await page.goto("/aerie/#/events");

  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  await expect(row(page, "front").filter({ hasText: "person" })).toBeVisible();
  await expect(row(page, "garage")).toBeVisible();
  await expect(row(page, "garage").getByText("going", { exact: true })).toBeVisible();
  await expect(row(page, "front").filter({ hasText: "person" }).getByText("ended", { exact: true })).toBeVisible();

  await pickOption(page, "Filter by camera", /^front$/);
  await expect(page.getByText("Camera: front")).toBeVisible();
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(row(page, "garage")).toHaveCount(0);
  expect(mock.listUrls.at(-1)).toBe("/api/events?cameras=front&limit=100");

  await pickOption(page, "Filter by label", /^person$/);
  await expect(page.getByText("Label: person")).toBeVisible();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(row(page, "garage")).toHaveCount(0);
  await expect(row(page, "front").filter({ hasText: "delivery" })).toHaveCount(0);
  expect(mock.listUrls.at(-1)).toBe("/api/events?cameras=front&labels=person&limit=100");
  expect(new URL(page.url()).hash).toBe("#/events?cameras=front&labels=person");

  // The filters survive a refresh.
  await page.reload();
  await expect(page.getByText("Camera: front")).toBeVisible();
  await expect(page.getByText("Label: person")).toBeVisible();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(row(page, "garage")).toHaveCount(0);

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  await expect(page.getByText("Camera: front")).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("#/events");
  expect(mock.listUrls.at(-1)).toBe("/api/events?limit=100");
});

test("sorts from the table header and pages through events without refetching", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 25 }, (_, i) => ({
    ...van,
    id: `ev-${i}`,
    camera: i % 2 === 0 ? "front" : "garage",
    label: i % 3 === 0 ? "person" : "car",
    sub_label: null,
    start_time: 1_700_000_000 + i * 10,
    top_score: i / 25,
  }));
  const mock = await mockEvents(page, { events: many });
  await page.goto("/aerie/#/events");

  await expect(page.getByText("25 events", { exact: true })).toBeVisible();
  await expect(page.getByText("1–20 of 25 events")).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
  expect(mock.listUrls).toHaveLength(1);

  await page.getByRole("button", { name: "Page 2" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(5);
  expect(new URL(page.url()).hash).toContain("page=2");
  expect(mock.listUrls).toHaveLength(1);

  await page.locator(".ant-table-thead th").filter({ hasText: "Score" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row").first()).toContainText("96%");
  expect(new URL(page.url()).hash).toBe("#/events?sort=score:desc");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
  expect(mock.listUrls).toHaveLength(1);

  await page.locator(".ant-table-thead th").filter({ hasText: "Score" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row").first()).toContainText("0%");
  expect(new URL(page.url()).hash).toBe("#/events?sort=score:asc");
});

test("opens the event detail drawer with snapshot, clip, metadata, downloads, prev/next and delete", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car, van] });
  await page.goto("/aerie/#/events");

  await row(page, "person").getByRole("button", { name: "View" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("3 / 3");
  expect(new URL(page.url()).hash).toBe("#/events?event=ev-1");

  const snapshot = drawer.locator('img[alt="Snapshot of person on front"]');
  await expect(snapshot).toBeVisible();
  await expect(snapshot).toHaveAttribute("src", "/api/events/ev-1/snapshot.jpg");

  const video = drawer.locator("video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", "/api/events/ev-1/clip.mp4");
  await expect(video).toHaveAttribute("poster", "/api/events/ev-1/snapshot.jpg");

  const snapLink = drawer.getByRole("link", { name: /Download snapshot/ });
  await expect(snapLink).toHaveAttribute("href", "/api/events/ev-1/snapshot.jpg");
  await expect(snapLink).toHaveAttribute("download", "event-ev-1-snapshot.jpg");
  const clipLink = drawer.getByRole("link", { name: /Download clip/ });
  await expect(clipLink).toHaveAttribute("href", "/api/events/ev-1/clip.mp4");
  await expect(clipLink).toHaveAttribute("download", "event-ev-1-clip.mp4");

  const descriptions = drawer.locator(".ant-descriptions");
  await expect(descriptions).toContainText("front");
  await expect(descriptions).toContainText("adult");
  await expect(descriptions).toContainText("10, 20, 110, 140");
  await expect(descriptions).toContainText("100 × 120 px");
  await expect(descriptions).toContainText("porch");
  await expect(descriptions).toContainText("driveway");
  await expect(descriptions).toContainText("92%");
  await expect(descriptions).toContainText("80%");
  await expect(descriptions).toContainText("1m 5s");
  await expect(descriptions).toContainText("ev-1");

  // Newest first: car, van, person. Step back to van, then to car with keys.
  await expect(drawer.getByRole("button", { name: "Next event" })).toBeDisabled();
  await drawer.getByRole("button", { name: "Previous event" }).click();
  await expect(drawer).toContainText("2 / 3");
  await expect(descriptions).toContainText("delivery");
  expect(new URL(page.url()).hash).toBe("#/events?event=ev-3");

  await page.keyboard.press("ArrowLeft");
  await expect(drawer).toContainText("1 / 3");
  await expect(descriptions).toContainText("garage");
  await expect(drawer.getByRole("button", { name: "Previous event" })).toBeDisabled();
  expect(new URL(page.url()).hash).toBe("#/events?event=ev-2");

  // Delete asks for confirmation, then closes the drawer and reloads the list.
  await drawer.getByRole("button", { name: /Delete event/ }).click();
  const pop = page.locator(".ant-popconfirm");
  await expect(pop).toContainText("Delete this event?");
  await expect(pop).toContainText("Its recordings stay.");
  await pop.getByRole("button", { name: "Delete", exact: true }).click();

  await expect(drawer).toHaveCount(0);
  await expect(row(page, "garage")).toHaveCount(0);
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  expect(mock.deleteUrls).toEqual(["/api/events/ev-2"]);
  expect(mock.listUrls).toHaveLength(2);
  expect(new URL(page.url()).hash).toBe("#/events");
});

test("reports a delete failure in the drawer and keeps the event", async ({ page }) => {
  await mockEvents(page, { events: [person, car], deleteFails: true });
  await page.goto("/aerie/#/events");

  await row(page, "person").getByRole("button", { name: "View" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /Delete event/ }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Delete", exact: true }).click();

  await expect(drawer.getByText("The event could not be deleted")).toBeVisible();
  await expect(drawer.getByText("the event is locked")).toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(row(page, "front")).toHaveCount(1);

  await drawer.locator(".ant-drawer-footer").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".ant-drawer-open")).toHaveCount(0);
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
});

test("shows the error state, retries, and clears an empty filtered list", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car], failFirst: true });
  await page.goto("/aerie/#/events");

  await expect(page.getByText("The events cannot be read")).toBeVisible();
  await expect(page.getByText("events are down")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(row(page, "front")).toBeVisible();
  expect(mock.listUrls).toHaveLength(2);
});

test("shows an empty filtered state and clears all filters", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car] });
  await page.goto("/aerie/#/events?cameras=front&labels=dog");

  await expect(page.getByText("Camera: front")).toBeVisible();
  await expect(page.getByText("Label: dog")).toBeVisible();
  await expect(page.getByText("No events match the filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear all filters" }).click();

  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(row(page, "front")).toBeVisible();
  await expect(row(page, "garage")).toBeVisible();
  await expect(page.getByText("No events match the filters.")).toHaveCount(0);
  expect(mock.listUrls.at(-1)).toBe("/api/events?limit=100");
  expect(new URL(page.url()).hash).toBe("#/events");
});

test("opens a linked event from the address bar and reports a missing one", async ({ page }) => {
  const dog: EventItem = {
    ...person,
    id: "ev-9",
    camera: "side",
    label: "dog",
    sub_label: "puppy",
    end_time: null,
    has_clip: false,
    has_snapshot: false,
    zones: [],
    entered_zones: [],
  };
  const mock = await mockEvents(page, { events: [person], extraEvents: { "ev-9": dog } });
  await page.goto("/aerie/#/events?event=ev-9");

  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  const descriptions = drawer.locator(".ant-descriptions");
  await expect(descriptions).toContainText("side");
  await expect(descriptions).toContainText("puppy");
  await expect(descriptions).toContainText("Ongoing");
  await expect(drawer.getByText("No clip was kept for this event.")).toBeVisible();
  await expect(drawer.getByText("No snapshot was kept for this event.")).toBeVisible();
  expect(mock.detailUrls).toEqual(["/api/events/ev-9"]);

  await page.goto("/aerie/#/events?event=ev-404");
  await expect(drawer.getByText("The event cannot be read")).toBeVisible();
  await expect(drawer.getByText("Event not found.")).toBeVisible();
  await drawer.locator(".ant-alert").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".ant-drawer-open")).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("#/events");
});

// Events for the timeline workflows, laid out on the current local day so the
// timeline shows them at predictable times.
const timelineNow = new Date();
const timelineDayStart = Math.floor(
  new Date(timelineNow.getFullYear(), timelineNow.getMonth(), timelineNow.getDate()).getTime() / 1000,
);
const timelineDayEnd = Math.floor(
  new Date(timelineNow.getFullYear(), timelineNow.getMonth(), timelineNow.getDate() + 1).getTime() / 1000,
);
const TIMELINE_DAY = timelineDayEnd - timelineDayStart;
const tlAt = (h: number, m: number, s = 0) => timelineDayStart + h * 3600 + m * 60 + s;

const tlPerson: EventItem = {
  ...person,
  id: "tl-person",
  camera: "front",
  label: "person",
  sub_label: "adult",
  start_time: tlAt(3, 15),
  end_time: tlAt(3, 20),
  zones: ["porch"],
  entered_zones: ["porch"],
};
const tlVan: EventItem = {
  ...van,
  id: "tl-van",
  camera: "front",
  label: "car",
  sub_label: "delivery",
  start_time: tlAt(3, 10),
  end_time: tlAt(3, 12),
};
const tlCar: EventItem = {
  ...car,
  id: "tl-car",
  camera: "garage",
  label: "car",
  sub_label: null,
  start_time: tlAt(5, 40),
  end_time: null,
};

test("Events timeline highlights event spans and a selected window filters the list", async ({ page }) => {
  const mock = await mockEvents(page, { events: [tlPerson, tlVan, tlCar] });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();

  const timeline = page.getByRole("slider", { name: "Events timeline" });
  await expect(timeline).toBeVisible();
  await expect(page.locator(".review-marker")).toHaveCount(3);
  await expect(page.locator('.review-marker[data-label="person"]')).toBeVisible();
  await expect(page.locator('.review-marker[data-ongoing="true"]')).toHaveCount(1);
  await expect(page.locator(".timeline-legend")).toContainText("Event");
  await expect(page.locator('.timeline-legend [data-legend-label="person"]')).toBeAttached();
  await expect(page.locator(".timeline-minimap")).toBeVisible();
  await expect(page.locator(".timeline-minimap-event")).toHaveCount(3);
  await expect(page.getByTestId("timeline-viewport")).toBeVisible();

  // Zoom in and reset: the timeline window clips the event spans and viewport.
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("6h");
  await expect(page.locator(".timeline-view-range")).toBeVisible();
  await expect(page.locator('.review-marker[data-label="person"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
  await expect(page.locator(".review-marker")).toHaveCount(3);

  // Drag from 02:00 to 05:00: the list narrows to overlapping events (person
  // and delivery van) while the garage car at 05:40 is filtered out.
  const box = (await timeline.boundingBox())!;
  const xAt = (t: number) => box.x + ((t - timelineDayStart) / TIMELINE_DAY) * box.width;
  const y = box.y + box.height * 0.25;
  await page.mouse.move(xAt(tlAt(2, 0)), y);
  await page.mouse.down();
  await page.mouse.move(xAt(tlAt(5, 0)), y, { steps: 8 });
  await expect(page.locator(".review-selection")).toBeVisible();
  await page.mouse.up();

  await expect(page.getByText("2 of 3 events", { exact: true })).toBeVisible();
  await expect(row(page, "person")).toBeVisible();
  await expect(row(page, "delivery")).toBeVisible();
  await expect(row(page, "garage")).toHaveCount(0);
  await expect(page.locator(".review-selection")).toBeVisible();
  await expect(page.locator(".timeline-status")).toContainText("·");
  await expect(page.locator(".timeline-minimap-selection")).toBeVisible();
  await expect(page.locator('.review-marker[data-label="car"][data-ongoing="true"]')).toHaveAttribute(
    "data-selected",
    "false",
  );
  // The window is a client-side timeline selection: the events query is unchanged.
  expect(mock.listUrls.every((u) => u === "/api/events?limit=100")).toBe(true);

  await page.getByRole("button", { name: /Clear selection/ }).click();
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  await expect(page.locator(".review-selection")).toHaveCount(0);
  await expect(row(page, "garage")).toBeVisible();

  // Clicking a quiet bin selects an empty window with a clear action.
  await page.mouse.click(xAt(tlAt(0, 30)), y);
  await expect(page.getByText("No events in the selected time window.")).toBeVisible();
  await expect(page.getByText("0 of 3 events")).toBeVisible();
  await page.getByRole("button", { name: "Show all events" }).click();
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();

  // Clicking an event span opens its detail drawer and highlights the span.
  await page.getByRole("button", { name: "Event person at 03:15:00" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".ant-descriptions")).toContainText("porch");
  expect(new URL(page.url()).hash).toContain("event=tl-person");
  await expect(page.locator('.review-marker[data-label="person"]')).toHaveAttribute("data-active", "true");
});

test("Events timeline keyboard selects and clears a window and jumps to events", async ({ page }) => {
  await mockEvents(page, { events: [tlPerson, tlVan, tlCar] });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  const timeline = page.getByRole("slider", { name: "Events timeline" });
  await timeline.focus();
  await expect(timeline).toHaveAttribute("aria-valuemin", String(timelineDayStart));
  await expect(timeline).toHaveAttribute("aria-valuemax", String(timelineDayEnd));

  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(page.locator(".review-selection")).toBeVisible();
  await expect(page.getByText("No events in the selected time window.")).toBeVisible();
  await expect(page.locator(".timeline-status")).toContainText("00:00:00 – 00:05:00");
  await page.keyboard.press("Escape");
  await expect(page.locator(".review-selection")).toHaveCount(0);
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();

  // Arrow keys move the playhead in five minute steps; the pill updates live.
  for (let i = 0; i < 38; i++) await page.keyboard.press("ArrowRight");
  await expect(timeline).toHaveAttribute("aria-valuenow", String(tlAt(3, 10)));
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("03:10:00");
  await page.keyboard.press("Enter");
  await expect(page.locator(".ant-drawer-open")).toBeVisible();
  expect(new URL(page.url()).hash).toContain("event=tl-van");
});

test.describe("Events on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("uses cards with a sort picker, opens the detail drawer and deletes with a confirm", async ({ page }) => {
    const mock = await mockEvents(page, { events: [person, car] });
    await page.goto("/aerie/#/events");

    await expect(page.locator(".ant-table")).toHaveCount(0);
    const cards = page.locator(".ant-col > .ant-card");
    await expect(cards.filter({ hasText: "front" })).toBeVisible();
    await expect(cards.filter({ hasText: "garage" })).toBeVisible();

    await page.getByRole("combobox", { name: "Sort events" }).click();
    await page
      .locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option")
      .filter({ hasText: "Oldest first" })
      .click();
    await expect(page).toHaveURL(/sort=time:asc/);

    const frontCard = cards.filter({ hasText: "front" });
    await frontCard.getByRole("button", { name: "View" }).click();
    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('img[alt="Snapshot of person on front"]')).toBeVisible();
    await expect(drawer.locator(".ant-descriptions")).toContainText("adult");
    await drawer.locator(".ant-drawer-footer").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".ant-drawer-open")).toHaveCount(0);

    page.once("dialog", (dialog) => {
      expect(dialog.message()).toBe("Delete this event? The recordings stay.");
      void dialog.accept();
    });
    await cards.filter({ hasText: "front" }).getByRole("button", { name: "Delete" }).click();

    await expect.poll(() => mock.deleteUrls.length).toBe(1);
    await expect(cards.filter({ hasText: "front" })).toHaveCount(0);
    await expect(cards.filter({ hasText: "garage" })).toBeVisible();
    expect(mock.deleteUrls).toEqual(["/api/events/ev-1"]);
  });
});

test.describe("Events timeline on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("fits the phone width, selects a time window and filters the cards", async ({ page }) => {
    await mockEvents(page, { events: [tlPerson, tlVan, tlCar] });
    await page.goto("/aerie/#/events");
    await expect(page.getByText("3 events", { exact: true })).toBeVisible();

    const timeline = page.getByRole("slider", { name: "Events timeline" });
    await expect(timeline).toBeVisible();
    await expect(page.locator(".review-marker")).toHaveCount(3);
    await expect(page.locator(".timeline-minimap")).toBeVisible();

    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("6h");
    await page.getByRole("button", { name: "Reset zoom" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");

    const box = (await timeline.boundingBox())!;
    const xAt = (t: number) => box.x + ((t - timelineDayStart) / TIMELINE_DAY) * box.width;
    const y = box.y + box.height * 0.25;
    await page.mouse.move(xAt(tlAt(2, 0)), y);
    await page.mouse.down();
    await page.mouse.move(xAt(tlAt(5, 0)), y, { steps: 8 });
    await page.mouse.up();

    await expect(page.getByText("2 of 3 events", { exact: true })).toBeVisible();
    const cards = page.locator(".ant-col > .ant-card");
    await expect(cards.filter({ hasText: "front" })).toHaveCount(2);
    await expect(cards.filter({ hasText: "garage" })).toHaveCount(0);
    await expect(page.locator(".timeline-minimap-selection")).toBeVisible();
    await page.getByRole("button", { name: /Clear selection/ }).click();
    await expect(page.getByText("3 events", { exact: true })).toBeVisible();
    await expect(cards.filter({ hasText: "garage" })).toHaveCount(1);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
