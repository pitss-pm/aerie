// Events: the table headers and empty state against the real container, then
// populated workflows with deterministic API answers: server-side filtering,
// paging and sorting, views, hover previews, live socket updates, keyboard
// navigation, calendar and date bounds, deep links and the detail drawer.
import { expect, test, type Page } from "@playwright/test";

test("Events shows the table headers and the empty state", async ({ page }) => {
  await page.goto("/aerie/#/events");

  const head = page.locator(".ant-table-thead");
  for (const name of ["Time", "Picture", "Camera", "Label", "Score", "State"]) {
    await expect(head.locator("th", { hasText: name })).toBeVisible();
  }

  const placeholder = page.locator(".ant-table-placeholder");
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toContainText("No events have been recorded yet");
  await expect(placeholder).toContainText("Events appear here when a camera records motion or a tracked object");
  await expect(placeholder.getByRole("link", { name: /Open Settings/ })).toBeVisible();
  await expect(placeholder.getByRole("link", { name: /Open Live/ })).toBeVisible();
  await expect(placeholder.locator(".ant-empty-description")).not.toContainText("No data");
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
  config?: Record<string, unknown>;
  cameras?: string[];
  labels?: string[];
  subLabels?: string[];
};

const DEFAULT_CONFIG = {
  cameras: {
    front: { zones: { porch: {}, driveway: {} } },
    garage: { zones: {} },
  },
  camera_groups: {},
};

function dayInZone(unixSeconds: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(unixSeconds * 1000));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function splitParam(v: string | null): string[] {
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

// serverQuery mirrors the Go /api/events filters, sorting and paging.
function serverQuery(list: EventItem[], url: URL, config: Record<string, unknown>) {
  const p = url.searchParams;
  const cameras = splitParam(p.get("cameras") ?? p.get("camera"));
  const groups = (config.camera_groups ?? {}) as Record<string, { cameras?: string[] }>;
  for (const g of splitParam(p.get("groups") ?? p.get("group"))) {
    cameras.push(...(groups[g]?.cameras ?? []));
  }
  if (splitParam(p.get("groups") ?? p.get("group")).length > 0 && cameras.length === 0) {
    return { out: [] as EventItem[], total: 0 };
  }
  const labels = splitParam(p.get("labels") ?? p.get("label"));
  const zones = splitParam(p.get("zones") ?? p.get("zone"));
  const subs = splitParam(p.get("sub_labels") ?? p.get("sub_label") ?? p.get("subLabels"));
  const after = Number(p.get("after") ?? 0);
  const before = Number(p.get("before") ?? 0);
  const minScore = p.get("min_score") === null ? undefined : Number(p.get("min_score"));
  const maxScore = p.get("max_score") === null ? undefined : Number(p.get("max_score"));
  const flag = (name: string): boolean | undefined => {
    const v = p.get(name);
    if (v === null) return undefined;
    if (["1", "true", "yes"].includes(v.toLowerCase())) return true;
    if (["0", "false", "no"].includes(v.toLowerCase())) return false;
    return undefined;
  };
  const hasClip = flag("has_clip");
  const hasSnapshot = flag("has_snapshot");
  let out = list.filter(
    (e) =>
      (cameras.length === 0 || cameras.includes(e.camera)) &&
      (labels.length === 0 || labels.includes(e.label)) &&
      (zones.length === 0 || zones.some((z) => e.entered_zones.includes(z))) &&
      (subs.length === 0 || (!!e.sub_label && subs.includes(e.sub_label))) &&
      (!(after > 0) || e.start_time >= after) &&
      (!(before > 0) || e.start_time <= before) &&
      (minScore === undefined || e.top_score >= minScore) &&
      (maxScore === undefined || e.top_score <= maxScore) &&
      (hasClip === undefined || e.has_clip === hasClip) &&
      (hasSnapshot === undefined || e.has_snapshot === hasSnapshot),
  );
  const [field, orderRaw] = (p.get("sort") ?? "time:desc").split(":");
  const order = orderRaw === "asc" ? 1 : -1;
  const primary = (a: EventItem, b: EventItem): number => {
    if (field === "score") return a.top_score - b.top_score;
    if (field === "camera") return a.camera.localeCompare(b.camera);
    if (field === "label") return a.label.localeCompare(b.label) || (a.sub_label ?? "").localeCompare(b.sub_label ?? "");
    return a.start_time - b.start_time;
  };
  out = [...out].sort((a, b) => {
    const pr = primary(a, b);
    return pr !== 0 ? pr * order : b.start_time - a.start_time;
  });
  const total = out.length;
  const offset = Math.max(0, Number(p.get("offset") ?? 0) || 0);
  const limit = Math.max(1, Number(p.get("limit") ?? 100) || 100);
  return { out: out.slice(offset, offset + limit), total };
}

async function mockEvents(page: Page, options: MockOptions) {
  let list = [...options.events];
  let listCalls = 0;
  const listUrls: string[] = [];
  const detailUrls: string[] = [];
  const deleteUrls: string[] = [];
  const summaryUrls: string[] = [];
  const vodUrls: string[] = [];
  const clipUrls: string[] = [];
  const config = options.config ?? DEFAULT_CONFIG;

  await page.route("**/api/config", (route) => route.fulfill({ json: config }));
  await page.route("**/api/cameras", (route) =>
    route.fulfill({
      json: (options.cameras ?? ["front", "garage"]).map((name) => ({ name, running_here: true })),
    }),
  );
  await page.route("**/api/labels", (route) => route.fulfill({ json: options.labels ?? ["person", "car"] }));
  await page.route("**/api/sub_labels", (route) => route.fulfill({ json: options.subLabels ?? [] }));
  await page.route("**/api/recordings/summary*", (route) => {
    const reqUrl = new URL(route.request().url());
    summaryUrls.push(reqUrl.pathname + reqUrl.search);
    const tz = reqUrl.searchParams.get("timezone") ?? "UTC";
    const groups = (config.camera_groups ?? {}) as Record<string, { cameras?: string[] }>;
    const camParam = reqUrl.searchParams.get("cameras");
    const groupParam = reqUrl.searchParams.get("groups") ?? reqUrl.searchParams.get("group");
    let cams: string[] | null = camParam && camParam !== "all" ? splitParam(camParam) : null;
    if (groupParam) {
      const groupCams = splitParam(groupParam).flatMap((g) => groups[g]?.cameras ?? []);
      cams = cams ? cams.filter((c) => groupCams.includes(c)) : groupCams;
    }
    const days: Record<string, boolean> = {};
    for (const e of list) {
      if (cams && !cams.includes(e.camera)) continue;
      days[dayInZone(e.start_time, tz)] = true;
    }
    return route.fulfill({ json: days });
  });
  await page.route("**/vod/**", (route) => {
    vodUrls.push(new URL(route.request().url()).pathname);
    // The mocked node has no readable recording for the playlist; the player
    // must fall back to the download stream with an honest warning.
    return route.fulfill({ status: 404, json: { message: "No recordings found." } });
  });
  await page.route("**/api/events/*/thumbnail.jpg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await page.route("**/api/events/*/snapshot.jpg", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: PICTURE }),
  );
  await page.route("**/api/events/*/clip.mp4", (route) => {
    clipUrls.push(new URL(route.request().url()).pathname);
    // An empty body is not decodable: the player must show an honest error.
    return route.fulfill({ status: 200, contentType: "video/mp4", body: "" });
  });

  await page.route("**/api/events/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/events/summary") {
      summaryUrls.push(url.pathname + url.search);
      const tz = url.searchParams.get("timezone") ?? "UTC";
      const groupsConfig = (config.camera_groups ?? {}) as Record<string, { cameras?: string[] }>;
      const camParam = url.searchParams.get("cameras");
      const groupParam = url.searchParams.get("groups") ?? url.searchParams.get("group");
      let cams: string[] | null = camParam && camParam !== "all" ? splitParam(camParam) : null;
      if (groupParam) {
        const groupCams = splitParam(groupParam).flatMap((g) => groupsConfig[g]?.cameras ?? []);
        cams = cams ? cams.filter((c) => groupCams.includes(c)) : groupCams;
      }
      const byDay: Record<string, EventItem[]> = {};
      for (const e of list) {
        if (cams && !cams.includes(e.camera)) continue;
        const day = dayInZone(e.start_time, tz);
        (byDay[day] ??= []).push(e);
      }
      const groups = Object.entries(byDay).flatMap(([day, events]) =>
        events.map((e) => ({
          camera: e.camera,
          label: e.label,
          sub_label: e.sub_label ?? null,
          day,
          zones: e.entered_zones,
          count: 1,
          data: {},
        })),
      );
      return route.fulfill({ json: groups });
    }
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
    const { out, total } = serverQuery(list, url, config);
    return route.fulfill({
      status: 200,
      headers: { "Content-Type": "application/json", "X-Total-Count": String(total) },
      body: JSON.stringify(out),
    });
  });

  return {
    listUrls,
    detailUrls,
    deleteUrls,
    summaryUrls,
    vodUrls,
    clipUrls,
    addEvent(e: EventItem) {
      list = [...list, e];
    },
    setEvents(next: EventItem[]) {
      list = [...next];
    },
  };
}

const OPTION = ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option";

async function pickOption(page: Page, combobox: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page
    .locator(OPTION)
    .filter({ hasText: option })
    .first()
    .click();
}

function row(page: Page, text: string) {
  return page.locator(".ant-table-tbody tr.ant-table-row").filter({ hasText: text });
}

// lastListUrl is the newest table list request, ignoring the timeline's
// whole-day fetches and newest-event probes (both ask for limit=100).
function lastListUrl(urls: string[]): string | undefined {
  return urls.filter((u) => !u.includes("limit=100")).at(-1);
}


async function confirmPopconfirm(page: Page) {
  const pop = page.locator(".ant-popconfirm");
  await expect(pop).toBeVisible();
  await pop.getByRole("button", { name: "Delete", exact: true }).click();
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
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?cameras=front&limit=20");

  await pickOption(page, "Filter by label", /^person$/);
  await expect(page.getByText("Label: person")).toBeVisible();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(row(page, "garage")).toHaveCount(0);
  await expect(row(page, "front").filter({ hasText: "delivery" })).toHaveCount(0);
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?cameras=front&labels=person&limit=20");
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
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?limit=20");
});

test("sorts from the table header and pages through events on the server", async ({ page }) => {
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
  expect(mock.listUrls.filter((u) => !u.includes("limit=100"))).toEqual(["/api/events?limit=20"]);

  await page.getByRole("button", { name: "Page 2" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(5);
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?offset=20&limit=20");
  expect(new URL(page.url()).hash).toContain("page=2");
  await expect(page.getByText("21–25 of 25 events")).toBeVisible();

  await page.locator(".ant-table-thead th").filter({ hasText: "Score" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row").first()).toContainText("96%");
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sort=score:desc&limit=20");
  expect(new URL(page.url()).hash).toBe("#/events?sort=score:desc");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);

  await page.locator(".ant-table-thead th").filter({ hasText: "Score" }).click();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row").first()).toContainText("0%");
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sort=score:asc&limit=20");
  expect(new URL(page.url()).hash).toBe("#/events?sort=score:asc");
});

test("reaches the oldest event through server paging and clamps the page after deleting it", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 241 }, (_, i) => ({
    ...car,
    id: `ev-${i}`,
    camera: "garage",
    label: i === 0 ? "oldest" : "car",
    start_time: 1_700_000_000 + i,
    top_score: 0.5,
  }));
  const mock = await mockEvents(page, { events: many });
  await page.goto("/aerie/#/events?page=13");

  await expect(page.getByText("241 events", { exact: true })).toBeVisible();
  await expect(page.getByText("241–241 of 241 events")).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(1);
  await expect(row(page, "oldest")).toBeVisible();
  expect(mock.listUrls).toContain("/api/events?offset=240&limit=20");

  // Deleting the only row on the last page clamps the URL to page 12.
  await row(page, "oldest").getByRole("button", { name: "Delete" }).click();
  await confirmPopconfirm(page);
  await expect(page.getByText("240 events", { exact: true })).toBeVisible();
  await expect(page.getByText("221–240 of 240 events")).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?page=12");
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?offset=220&limit=20");
});

test("filters score range, sub-labels, clip and snapshot on the server so older events are reachable", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 150 }, (_, i) => ({
    ...person,
    id: `ev-${i}`,
    camera: "front",
    label: "person",
    sub_label: i === 30 ? "vip" : null,
    start_time: 1_700_000_000 + i,
    top_score: i === 30 ? 0.97 : 0.2 + (i % 10) / 100,
    has_clip: i === 30,
    has_snapshot: i !== 30,
  }));
  const mock = await mockEvents(page, { events: many, subLabels: ["vip"] });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("150 events", { exact: true })).toBeVisible();

  // The 97% event is the 31st oldest, beyond the first page by time; the
  // server filters bring it into reach.
  await page.getByLabel("Minimum score").fill("90");
  await page.getByLabel("Minimum score").press("Tab");
  await expect(page.getByText("Score ≥ 90%")).toBeVisible();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(row(page, "vip")).toBeVisible();
  await expect(row(page, "vip")).toContainText("97%");
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?min_score=0.9&limit=20");

  await page.getByLabel("Maximum score").fill("90");
  await page.getByLabel("Maximum score").press("Tab");
  await expect(page.getByText("Score ≤ 90%")).toBeVisible();
  await expect(page.getByText("No events match the filters.")).toBeVisible();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?min_score=0.9&max_score=0.9&limit=20");
  await page.getByLabel("Remove Score ≥ 90%").click();
  await page.getByLabel("Remove Score ≤ 90%").click();
  await expect(page.getByText("150 events", { exact: true })).toBeVisible();

  await page
    .getByRole("combobox", { name: "Filter by sub-label" })
    .click();
  await page.locator(OPTION).filter({ hasText: /^vip$/ }).click();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(row(page, "vip")).toBeVisible();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sub_labels=vip&limit=20");

  await page.getByRole("combobox", { name: "Has clip" }).click();
  await page.locator(OPTION).filter({ hasText: /^Yes$/ }).last().click();
  await expect(page.getByText("Has clip: Yes")).toBeVisible();
  await expect(row(page, "vip")).toBeVisible();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sub_labels=vip&has_clip=1&limit=20");

  await page.getByRole("combobox", { name: "Has snapshot" }).click();
  await page.locator(OPTION).filter({ hasText: /^No$/ }).last().click();
  await expect(page.getByText("Has snapshot: No")).toBeVisible();
  await expect(row(page, "vip")).toBeVisible();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sub_labels=vip&has_clip=1&has_snapshot=0&limit=20");

  await page.getByRole("combobox", { name: "Has snapshot" }).click();
  await page.locator(OPTION).filter({ hasText: /^Yes$/ }).last().click();
  await expect(page.getByText("No events match the filters.")).toBeVisible();
});

test("opens the event detail drawer with snapshot, seekable clip fallback, metadata, downloads, prev/next and delete", async ({ page }) => {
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

  // The clip asks for the seekable VOD playlist first; with no recording it
  // falls back to the MP4 stream and says seeking is unavailable.
  await expect.poll(() => mock.vodUrls.some((u) => u.startsWith("/vod/front/start/1699999996.000/end/"))).toBe(true);
  await expect(drawer.getByText("Seekable playback is not available for this clip.")).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Try seekable playback/ })).toBeVisible();
  // The mocked download stream is empty, so the player reports that playing
  // it failed instead of showing a silent black box.
  await expect.poll(() => mock.clipUrls).toContain("/api/events/ev-1/clip.mp4");
  await expect(drawer.getByText("The clip cannot be played")).toBeVisible();
  await expect(drawer.getByText("The download stream could not be played.")).toBeVisible();

  const snapLink = drawer.getByRole("link", { name: /Download snapshot/ });
  await expect(snapLink).toHaveAttribute("href", "/api/events/ev-1/snapshot.jpg");
  await expect(snapLink).toHaveAttribute("download", "event-ev-1-snapshot.jpg");
  const clipLink = drawer.getByRole("link", { name: /Download clip/ });
  await expect(clipLink).toHaveAttribute("href", "/api/events/ev-1/clip.mp4");
  await expect(clipLink).toHaveAttribute("download", "event-ev-1-clip.mp4");
  await expect(drawer.getByRole("link", { name: /Open in Playback/ })).toHaveAttribute(
    "href",
    /#\/playback\?camera=front&day=\d{4}-\d{2}-\d{2}&at=1699999996$/,
  );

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
  await expect.poll(() => mock.listUrls.filter((u) => !u.includes("limit=100")).length).toBe(2);
  expect(new URL(page.url()).hash).toBe("#/events");
});

test("copies the event link and opens the event in Playback", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  await mockEvents(page, { events: [person, car] });
  await page.goto("/aerie/#/events?event=ev-1");

  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /Copy link/ }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied.at(-1)).toBe(page.url());
  expect(copied.at(-1)).toContain("event=ev-1");

  const playbackHref = await drawer.getByRole("link", { name: /Open in Playback/ }).getAttribute("href");
  await drawer.getByRole("link", { name: /Open in Playback/ }).click();
  await expect(page).toHaveURL(/#\/playback\?camera=front&day=\d{4}-\d{2}-\d{2}&at=1699999996$/);
  await expect(page.locator(".ant-select-single")).toContainText("front");
  const dayValue = await page
    .locator(".ant-picker input")
    .first()
    .inputValue();
  const dayParam = new URLSearchParams(playbackHref!.split("?")[1]).get("day");
  expect(playbackHref).toContain(`day=${dayParam}`);
  expect(dayValue).toContain(dayParam!);
});

test("reports a delete failure in the drawer and keeps the event", async ({ page }) => {
  await mockEvents(page, { events: [person, car], deleteFails: true });
  await page.goto("/aerie/#/events");

  await row(page, "person").getByRole("button", { name: "View" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /Delete event/ }).click();
  await confirmPopconfirm(page);

  await expect(drawer.getByText("The event could not be deleted")).toBeVisible();
  await expect(drawer.getByText("the event is locked")).toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(row(page, "front")).toHaveCount(1);

  await drawer.locator(".ant-drawer-footer").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".ant-drawer-open")).toHaveCount(0);
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
});

test("shows the error state and retries", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car], failFirst: true });
  await page.goto("/aerie/#/events");

  await expect(page.getByText("The events cannot be read")).toBeVisible();
  await expect(page.getByText("events are down")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(row(page, "front")).toBeVisible();
  expect(mock.listUrls.filter((u) => !u.includes("limit=100"))).toHaveLength(2);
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
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?limit=20");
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

test("switches between table, grid and summary views, changes columns and persists them", async ({ page }) => {
  const events = [person, { ...car, id: "ev-3", label: "person" }, car];
  await mockEvents(page, { events });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();

  await page.locator(".ant-segmented-item-label", { hasText: "Grid" }).click();
  const grid = page.getByTestId("events-grid");
  await expect(grid).toBeVisible();
  await expect(page.getByTestId("event-grid-card")).toHaveCount(3);
  expect(new URL(page.url()).hash).toBe("#/events?view=grid");
  expect(await page.evaluate(() => localStorage.getItem("aerie-events-view"))).toBe("grid");

  const columns = page.getByLabel("Grid columns");
  await columns.fill("3");
  await columns.press("Tab");
  await expect(page.locator('[data-grid-column="3"]')).toHaveCount(3);
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?view=grid&columns=3");
  expect(await page.evaluate(() => localStorage.getItem("aerie-events-columns"))).toBe("3");

  // The persisted preference restores the grid on reload.
  await page.goto("/aerie/#/events");
  await expect(page.getByTestId("events-grid")).toHaveAttribute("data-columns", "3");
  await expect(page.locator('[data-grid-column="3"]')).toHaveCount(3);

  await page.locator(".ant-segmented-item-label", { hasText: "Summary" }).click();
  await expect(page.getByTestId("events-summary-view")).toBeVisible();
  await expect(page.getByTestId("summary-group-person")).toContainText("2 on this page");
  await expect(page.getByTestId("summary-group-car")).toContainText("1 on this page");
  await expect(page.getByTestId("summary-group-person").getByRole("button", { name: /Open person event/ })).toHaveCount(2);

  await page.getByRole("button", { name: "View all person events" }).click();
  await expect(page.getByText("Label: person")).toBeVisible();
  await expect(row(page, "person")).toHaveCount(2);
  await expect(row(page, "garage").filter({ hasText: "car" })).toHaveCount(0);
});

test("shows hover preview, metadata tooltip and score/label/time overlays on grid cards", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person, car] });
  await page.goto("/aerie/#/events?view=grid");
  const grid = page.getByTestId("events-grid");
  await expect(grid).toBeVisible();

  const frontCard = page.getByTestId("event-grid-card").filter({ hasText: "front" });
  await expect(frontCard.locator('[data-overlay="label"]')).toHaveText("person · adult");
  await expect(frontCard.locator('[data-overlay="score"]')).toHaveText("92%");
  await expect(frontCard.locator('[data-overlay="time"]')).not.toBeEmpty();
  await expect(frontCard.locator('[data-overlay="clip"]')).toBeVisible();

  const thumb = frontCard.getByRole("button", { name: "Open person event on front" });
  await thumb.hover();
  await expect(page.getByTestId("event-thumbnail-tooltip")).toContainText("front · person (adult)");
  await expect(page.getByTestId("event-thumbnail-tooltip")).toContainText("Top score 92%");
  // Hovering a clip asks for its VOD preview; the mocked 404 falls back to the
  // snapshot cleanly.
  await expect.poll(() => mock.vodUrls.length).toBeGreaterThan(0);
  await expect(frontCard.locator('[data-hover-preview="poster"]')).toBeVisible();

  // An event without a clip starts no preview preview request.
  const garageCard = page.getByTestId("event-grid-card").filter({ hasText: "garage" });
  const before = mock.vodUrls.length;
  await garageCard.getByRole("button", { name: "Open car event on garage" }).hover();
  await expect(garageCard.locator("[data-hover-preview]")).toHaveCount(0);
  expect(mock.vodUrls.length).toBe(before);
});

test("receives live updates over the events socket and shows a new-events pill", async ({ page }) => {
  const mock = await mockEvents(page, { events: [person] });
  const sockets: { send: (data: string) => void }[] = [];
  await page.routeWebSocket(/\/ws$/, (ws) => {
    sockets.push({ send: (data) => ws.send(data) });
  });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect.poll(() => sockets.length).toBe(1);

  const newer: EventItem = { ...person, id: "ev-new", label: "car", start_time: person.start_time + 300 };
  mock.addEvent(newer);
  sockets[0].send(
    JSON.stringify({
      topic: "events",
      payload: JSON.stringify({ type: "new", before: {}, after: newer }),
    }),
  );

  const pill = page.getByTestId("new-events-pill");
  await expect(pill).toHaveText("1 new event");
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row").first()).toContainText("car");
  await pill.click();
  await expect(pill).toHaveCount(0);

  // Pausing live ignores socket messages (the poll is off too).
  await page.getByRole("switch", { name: "Refresh every 10 seconds" }).click();
  const before = mock.listUrls.length;
  mock.addEvent({ ...person, id: "ev-old", label: "dog", start_time: person.start_time - 300 });
  sockets[0].send(
    JSON.stringify({ topic: "events", payload: JSON.stringify({ type: "new", before: {}, after: {} }) }),
  );
  await page.waitForTimeout(600);
  expect(mock.listUrls.length).toBe(before);
  await expect(page.getByTestId("new-events-pill")).toHaveCount(0);
});

test("whole-day date range includes late events and clears back to all time", async ({ page }) => {
  const dayStart = await page.evaluate(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return Math.floor(d.getTime() / 1000);
  });
  const dayEnd = dayStart + 86399;
  const lateToday: EventItem = { ...person, id: "late", label: "late", start_time: dayStart + 23 * 3600 + 30 * 60 };
  const earlyToday: EventItem = { ...person, id: "early", label: "early", start_time: dayStart + 10 };
  const tomorrow: EventItem = { ...car, id: "tomorrow", label: "tomorrow", start_time: dayStart + 86400 + 600 };
  const mock = await mockEvents(page, { events: [lateToday, earlyToday, tomorrow] });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();

  await page.locator(".ant-picker-range").click();
  const preset = page.locator(".ant-picker-presets").getByText("Today", { exact: true });
  await expect(preset).toBeVisible();
  await preset.click();

  await expect.poll(() => lastListUrl(mock.listUrls)).toBe(
    `/api/events?after=${dayStart}&before=${dayEnd}&limit=20`,
  );
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect(page.getByText("late")).toBeVisible();
  await expect(page.getByText("early")).toBeVisible();
  await expect(row(page, "tomorrow")).toHaveCount(0);
  await expect(page.getByText(/^From /)).toBeVisible();
  await expect(page.getByText(/^Until /)).toBeVisible();

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/events");
});

test("opens the activity calendar with day markers, day navigation and Last 24 hours / All time", async ({ page }) => {
  const { dayStart, today } = await page.evaluate(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      dayStart: Math.floor(d.getTime() / 1000),
      today: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    };
  });
  const todayEvent: EventItem = { ...person, id: "today-ev", label: "today", start_time: dayStart + 60 };
  const mock = await mockEvents(page, { events: [todayEvent] });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  // Next day is disabled on today and only advances to today from yesterday.
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();

  await page.getByRole("button", { name: /Pick a day/ }).click();
  const calendar = page.getByTestId("event-activity-calendar");
  await expect(calendar).toBeVisible();
  await expect.poll(() => calendar.locator(`[data-calendar-day="${today}"]`).getAttribute("data-calendar-events")).toBe("1");
  await expect(calendar.locator(`[data-calendar-day="${today}"]`)).toHaveAttribute("data-calendar-recordings", "true");
  await expect.poll(() => mock.summaryUrls.some((u) => u.startsWith("/api/events/summary?timezone="))).toBe(true);
  await expect.poll(() => mock.summaryUrls.some((u) => u.startsWith("/api/recordings/summary?timezone="))).toBe(true);

  // Pick today from the calendar: the list is filtered to the whole local day.
  await calendar.locator(`[data-calendar-day="${today}"]`).click();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe(
    `/api/events?after=${dayStart}&before=${dayStart + 86399}&limit=20`,
  );
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await expect(page.getByText(/^From /)).toBeVisible();

  // Previous day shifts the window by one day; the chip label follows.
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe(
    `/api/events?after=${dayStart - 86400}&before=${dayStart - 1}&limit=20`,
  );
  await expect(page.getByText("No events match the filters.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next day" })).toBeEnabled();
  await page.getByRole("button", { name: "Next day" }).click();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe(
    `/api/events?after=${dayStart}&before=${dayStart + 86399}&limit=20`,
  );
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();

  // Last 24 hours and All time quick choices.
  await page.getByRole("button", { name: /Pick a day/ }).click();
  await calendar.getByRole("button", { name: "Last 24 hours" }).click();
  await expect
    .poll(() => lastListUrl(mock.listUrls))
    .toMatch(/^\/api\/events\?after=\d+&before=\d+&limit=20$/);
  const last24 = new URL("http://x" + lastListUrl(mock.listUrls)!).searchParams;
  expect(Number(last24.get("before")) - Number(last24.get("after"))).toBe(86400);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Pick a day/ }).click();
  await calendar.getByRole("button", { name: "All time" }).click();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/events");
});

test("offers camera groups and sub-labels from config and the full lists", async ({ page }) => {
  const mock = await mockEvents(page, {
    events: [person, { ...car, label: "person" }],
    subLabels: ["vip"],
    config: {
      cameras: { front: { zones: { porch: {} } }, garage: { zones: {} } },
      camera_groups: { outside: { cameras: ["front", "garage"], order: 1 } },
    },
  });
  await page.goto("/aerie/#/events?group=outside");
  await expect(page.locator(".ant-tag").filter({ hasText: "Group: outside" })).toBeVisible();
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
  await expect.poll(() => mock.listUrls[0]).toBe("/api/events?groups=outside&limit=20");

  await page.getByRole("combobox", { name: "Filter by camera" }).click();
  await expect(page.locator(OPTION).filter({ hasText: "Group: outside" })).toBeVisible();
  await expect(page.locator(OPTION).filter({ hasText: /^front$/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("combobox", { name: "Filter by sub-label" }).click();
  await expect(page.locator(OPTION).filter({ hasText: /^vip$/ })).toBeVisible();
});

test("accepts static aliases, preserves unknown params and Back restores previous filters", async ({ page }) => {
  await mockEvents(page, { events: [person, car] });
  await page.goto("/aerie/#/events?event_id=ev-1");
  await expect(page.locator(".ant-drawer-open")).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?event=ev-1");

  await page.goto("/aerie/#/events?id=ev-2");
  await expect(page.locator(".ant-drawer-open")).toContainText("garage");
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?event=ev-2");

  await page.goto("/aerie/#/events?foo=bar&cameras=front");
  await expect(page.getByText("Camera: front")).toBeVisible();
  await expect(page.getByLabel("Remove Camera: front")).toBeVisible();
  await page.getByLabel("Remove Camera: front").click();
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?foo=bar");
  await expect(page.getByText("2 events", { exact: true })).toBeVisible();

  // Filter changes push history entries, so Back restores the prior view.
  await page.goto("/aerie/#/events");
  await pickOption(page, "Filter by camera", /^front$/);
  await expect(page.getByText("Camera: front")).toBeVisible();
  await pickOption(page, "Filter by label", /^person$/);
  await expect(page.getByText("Label: person")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Camera: front")).toBeVisible();
  await expect(page.getByText("Label: person")).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("#/events?cameras=front");
});

test("navigates rows with the keyboard and restores focus after closing the drawer", async ({ page }) => {
  await mockEvents(page, { events: [person, car, van] });
  await page.goto("/aerie/#/events");
  const rows = page.locator(".ant-table-tbody tr.ant-table-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute("data-event-id", "ev-2");

  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(rows.nth(2)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();

  const beforeScroll = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("PageDown");
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(beforeScroll);

  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  expect(new URL(page.url()).hash).toContain("event=ev-3");

  await drawer.locator(".ant-drawer-footer").getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(rows.nth(1)).toBeFocused();
  await expect(page.getByTestId("events-summary")).toHaveAttribute("role", "status");
});

test("formats times with the configured 24-hour clock and timezone", async ({ page }) => {
  await mockEvents(page, {
    events: [person],
    config: {
      ...DEFAULT_CONFIG,
      ui: { time_format: "24hour", timezone: "UTC", date_style: "short", time_style: "medium" },
    },
  });
  await page.goto("/aerie/#/events");
  const timeCell = row(page, "person").locator("td").nth(1);
  await expect(timeCell).toContainText("22:13:20");
  await expect(timeCell).toContainText(/2023/);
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

  await expect(page.getByText("2 events", { exact: true })).toBeVisible();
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
  // The window is a server-side time filter: the last list query carries
  // after/before bounds for the selected range.
  await expect.poll(() => lastListUrl(mock.listUrls) ?? "").toContain(`after=${tlAt(2, 0)}`);
  const windowQuery = new URL("http://x" + lastListUrl(mock.listUrls)!).searchParams;
  expect(Number(windowQuery.get("before"))).toBeGreaterThanOrEqual(tlAt(5, 0) - 1);

  await page.getByRole("button", { name: /Clear selection/ }).click();
  await expect(page.getByText("3 events", { exact: true })).toBeVisible();
  await expect(page.locator(".review-selection")).toHaveCount(0);
  await expect(row(page, "garage")).toBeVisible();
  await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?limit=20");

  // Clicking a quiet bin selects an empty window with a clear action.
  await page.mouse.click(xAt(tlAt(0, 30)), y);
  await expect(page.getByText("No events in the selected time window.")).toBeVisible();
  await expect(page.getByText("0 events", { exact: true })).toBeVisible();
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
  // The timeline fetches the day separately from the table; wait for its
  // markers before keyboard jumps depend on them.
  await expect(page.locator(".review-marker")).toHaveCount(3);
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

  test("uses cards with a sort picker, opens the detail drawer and deletes with a styled confirm", async ({ page }) => {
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
    await expect.poll(() => lastListUrl(mock.listUrls)).toBe("/api/events?sort=time:asc&limit=20");

    const frontCard = cards.filter({ hasText: "front" });
    await frontCard.getByRole("button", { name: "View" }).click();
    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('img[alt="Snapshot of person on front"]')).toBeVisible();
    await expect(drawer.locator(".ant-descriptions")).toContainText("adult");
    await drawer.locator(".ant-drawer-footer").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator(".ant-drawer-open")).toHaveCount(0);

    await cards.filter({ hasText: "front" }).getByRole("button", { name: "Delete" }).click();
    const pop = page.locator(".ant-popconfirm");
    await expect(pop).toContainText("Delete this event?");
    await expect(pop).toContainText("Its recordings stay.");
    await pop.getByRole("button", { name: "Delete", exact: true }).click();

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

    await expect(page.getByText("2 events", { exact: true })).toBeVisible();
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

test("grid view pages through the server result and renders exactly the chosen columns", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
    ...person,
    id: `grid-${i}`,
    camera: i % 7 === 0 ? "front" : "front_yard",
    label: i % 2 === 0 ? "person" : "car",
    sub_label: null,
    start_time: 1_700_000_000 + i * 10,
    top_score: 0.5 + (i % 5) * 0.09,
  }));
  await mockEvents(page, { events: many });
  await page.goto("/aerie/#/events?view=grid&columns=5");
  const grid = page.getByTestId("events-grid");
  await expect(grid).toHaveAttribute("data-columns", "5");
  await expect(page.getByTestId("event-grid-card")).toHaveCount(20);
  await expect(page.getByText("1–20 of 34 events")).toBeVisible();

  // 5 columns: the first five cards share a row, the sixth wraps.
  const tops = await page
    .getByTestId("event-grid-card")
    .evaluateAll((els) => els.slice(0, 6).map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops.slice(0, 5)).size).toBe(1);
  expect(tops[5]).toBeGreaterThan(tops[0]);

  await page.getByRole("button", { name: "Page 2" }).click();
  await expect(page.getByTestId("event-grid-card")).toHaveCount(14);
  await expect(page.getByText("21–34 of 34 events")).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events?page=2&view=grid&columns=5");

  await page.goBack();
  await expect(page.getByTestId("event-grid-card")).toHaveCount(20);
  await expect(page.getByText("1–20 of 34 events")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/events?view=grid&columns=5");
});

test("timeline day stepper loads another day from later pages and window selection filters on the server", async ({ page }) => {
  const dayStart = Date.UTC(2026, 11, 20, 0, 0, 0) / 1000;
  const dayEnd = Date.UTC(2026, 11, 21, 0, 0, 0) / 1000;
  const yesterdayStart = dayStart - 86400;
  const todayEvents: EventItem[] = Array.from({ length: 20 }, (_, i) => ({
    ...person,
    id: `d20-${i}`,
    camera: "front",
    label: i === 0 ? "person" : "motion",
    sub_label: null,
    start_time: dayStart + 3600 + i * 60,
    end_time: dayStart + 3600 + i * 60 + 20,
  }));
  const yesterdayEvents: EventItem[] = Array.from({ length: 8 }, (_, i) => ({
    ...van,
    id: `d19-${i}`,
    camera: "garage",
    label: i === 0 ? "delivery" : "motion",
    sub_label: null,
    start_time: yesterdayStart + 10 * 3600 + i * 60,
    end_time: yesterdayStart + 10 * 3600 + i * 60 + 20,
  }));
  const mock = await mockEvents(page, {
    events: [...yesterdayEvents, ...todayEvents],
    config: { ...DEFAULT_CONFIG, ui: { timezone: "UTC", time_format: "24hour" } },
  });
  await page.goto("/aerie/#/events");
  await expect(page.getByText("28 events", { exact: true })).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
  await expect(page.getByText("Sun, Dec 20, 2026")).toBeVisible();
  await expect(page.locator(".review-marker")).toHaveCount(20);

  // Page 1 only has today's 20 events; the stepper fetches the whole day.
  await page.getByRole("button", { name: "Previous timeline day" }).click();
  await expect(page.getByText("Sat, Dec 19, 2026")).toBeVisible();
  await expect(page.locator(".review-marker")).toHaveCount(8);
  await expect(page.getByText("No events on this day.")).toHaveCount(0);
  await expect(page.locator('.review-marker[data-label="delivery"]')).toBeVisible();
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
  await expect.poll(() => mock.listUrls.some((u) => u.includes(`after=${yesterdayStart}`) && u.includes("limit=100"))).toBe(true);

  await page.getByRole("button", { name: "Next timeline day" }).click();
  await expect(page.locator(".review-marker")).toHaveCount(20);

  // A window spanning a busy day filters all 20 matching events on the server,
  // including the ones on page 2 of the unfiltered list.
  await page.goto("/aerie/#/events");
  await expect(page.locator(".timeline-legend")).toContainText("Event");
  const timeline = page.getByRole("slider", { name: "Events timeline" });
  const box = (await timeline.boundingBox())!;
  const xAt = (t: number) => box.x + ((t - dayStart) / (dayEnd - dayStart)) * box.width;
  const y = box.y + box.height * 0.25;
  await page.mouse.move(xAt(dayStart + 3500), y);
  await page.mouse.down();
  await page.mouse.move(xAt(dayStart + 3600 + 20 * 60), y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => lastListUrl(mock.listUrls) ?? "").toContain("after=");
  // The server matches 20 events across the window and keeps the pager total.
  await expect(page.getByText("1–20 of 20 events")).toBeVisible();
});

test.describe("Events timeline in a configured timezone", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("shows the New York day and 12-hour labels in both list and timeline", async ({ page }) => {
    const ui = { timezone: "America/New_York", time_format: "12hour", date_style: "medium", time_style: "medium" };
    const start = Date.UTC(2026, 11, 21, 4, 30, 0) / 1000; // Dec 20 23:30 New York, Dec 21 13:30 Tokyo
    const nyEvent: EventItem = { ...person, id: "ny-1", camera: "front", label: "person", start_time: start, end_time: start + 120 };
    await mockEvents(page, { events: [nyEvent], config: { ...DEFAULT_CONFIG, ui } });
    await page.goto("/aerie/#/events");
    await expect(page.getByText("1 event", { exact: true })).toBeVisible();
    const rowText = await row(page, "person").textContent();
    expect(rowText).toContain("Dec 20, 2026");
    expect(rowText).toMatch(/11:30:00\s?PM/i);

    // Timeline header, day bounds and ticks follow the configured zone/clock.
    await expect(page.getByText("Sun, Dec 20, 2026")).toBeVisible();
    const track = page.getByRole("slider", { name: "Events timeline" });
    const nyFrom = Date.UTC(2026, 11, 20, 5, 0, 0) / 1000;
    const nyBefore = Date.UTC(2026, 11, 21, 5, 0, 0) / 1000;
    await expect(track).toHaveAttribute("aria-valuemin", String(nyFrom));
    await expect(track).toHaveAttribute("aria-valuemax", String(nyBefore));
    await expect(page.locator('.review-marker[data-label="person"]')).toHaveAttribute("aria-label", /11:30:00\s?PM/i);
    await expect(page.locator(".timeline-tick-label").filter({ hasText: /^12:00\s?PM$/i })).toBeVisible();

    // Calendar today and future days follow the configured zone too.
    await page.getByRole("button", { name: /Pick a day/ }).click();
    const calendar = page.getByTestId("event-activity-calendar");
    await expect(calendar).toBeVisible();
    const todayNY = await page.evaluate(() => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      return `${get("year")}-${get("month")}-${get("day")}`;
    });
    await expect(calendar.locator(`[data-calendar-day="${todayNY}"]`)).toHaveClass(/ant-picker-calendar-date-today/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
  });
});

test("new-events pill counts a real arrival on page 2 and opens it on page 1", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
    ...person,
    id: `pill-${i}`,
    camera: i % 2 === 0 ? "front" : "garage",
    label: i % 3 === 0 ? "person" : "car",
    start_time: 1_700_000_000 + i * 10,
  }));
  const mock = await mockEvents(page, { events: many });
  const sockets: { send: (data: string) => void }[] = [];
  await page.routeWebSocket(/\/ws$/, (ws) => {
    sockets.push({ send: (data) => ws.send(data) });
  });
  await page.goto("/aerie/#/events?page=2");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(14);
  await expect.poll(() => sockets.length).toBe(1);

  const newer: EventItem = {
    ...person,
    id: "ev-new-offpage",
    camera: "front",
    label: "person",
    start_time: 1_700_010_000,
  };
  mock.addEvent(newer);
  sockets[0].send(
    JSON.stringify({ topic: "events", payload: JSON.stringify({ type: "new", before: {}, after: newer }) }),
  );
  const pill = page.getByTestId("new-events-pill");
  // Only the genuinely new event is counted, not the older row sliding onto page 2.
  await expect(pill).toHaveText("1 new event");
  await pill.click();
  await expect(page.locator('.ant-table-tbody tr[data-event-id="ev-new-offpage"]')).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe("#/events");
});

test("drawer shows the global position and steps across page boundaries", async ({ page }) => {
  const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
    ...person,
    id: `drawer-${i}`,
    camera: "front",
    label: "person",
    start_time: 1_700_000_000 + i * 10,
  }));
  await mockEvents(page, { events: many });
  await page.goto("/aerie/#/events");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);

  // The last row on page 1 is item 20 of 34.
  const lastRow = page.locator(".ant-table-tbody tr.ant-table-row").nth(19);
  await lastRow.getByRole("button", { name: "View" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".ant-drawer-extra")).toContainText("20 / 34");

  await drawer.getByRole("button", { name: "Next event" }).click();
  await expect(drawer.locator(".ant-drawer-extra")).toContainText("21 / 34");
  await expect.poll(() => new URL(page.url()).hash).toContain("page=2");
  await expect.poll(() => new URL(page.url()).hash).toContain("event=drawer-13");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(14);

  await drawer.getByRole("button", { name: "Previous event" }).click();
  await expect(drawer.locator(".ant-drawer-extra")).toContainText("20 / 34");
  await expect.poll(() => new URL(page.url()).hash).toContain("event=drawer-14");
  await expect(page.locator(".ant-table-tbody tr.ant-table-row")).toHaveCount(20);
});

test("stacks the clip fallback alert and retry button at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockEvents(page, { events: [person] });
  await page.goto("/aerie/#/events");
  await page.locator(".ant-col > .ant-card").filter({ hasText: "front" }).getByRole("button", { name: "View" }).click();
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  const warning = drawer.locator(".ant-alert-warning");
  await expect(warning).toBeVisible();
  await expect(warning.getByText("Seekable playback is not available for this clip.")).toBeVisible();
  const retry = warning.getByRole("button", { name: /Try seekable playback/ });
  await expect(retry).toBeVisible();

  const alertBox = (await warning.boundingBox())!;
  const descBox = (await warning.locator(".ant-alert-description").boundingBox())!;
  const textBox = (await warning.locator(".ant-alert-description span").first().boundingBox())!;
  const retryBox = (await retry.boundingBox())!;
  expect(alertBox.width).toBeGreaterThan(300);
  expect(alertBox.height).toBeLessThan(220);
  expect(descBox.width).toBeGreaterThan(230);
  // The retry action stacks below the warning text, not beside it.
  expect(retryBox.y).toBeGreaterThanOrEqual(textBox.y + textBox.height - 2);
  expect(retryBox.x).toBeLessThan(textBox.x + 16);
});

test("calendar recording markers follow the camera group filter", async ({ page }) => {
  const nowUtc = new Date();
  const todayUtcStart = Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()) / 1000;
  const yesterdayUtcStart = todayUtcStart - 86400;
  const todayKey = dayInZone(todayUtcStart + 3600, "UTC");
  const yesterdayKey = dayInZone(yesterdayUtcStart + 3600, "UTC");
  const frontToday: EventItem = { ...person, id: "grp-front", camera: "front", start_time: todayUtcStart + 3600 };
  const garageYesterday: EventItem = {
    ...car,
    id: "grp-garage",
    camera: "garage",
    start_time: yesterdayUtcStart + 3600,
    end_time: yesterdayUtcStart + 3660,
  };
  const config = {
    cameras: { front: { zones: {} }, garage: { zones: {} } },
    camera_groups: { outside: { cameras: ["front"], order: 1 } },
    ui: { timezone: "UTC" },
  };
  const mock = await mockEvents(page, { events: [frontToday, garageYesterday], config });
  await page.goto("/aerie/#/events?group=outside");
  await expect(page.locator(".ant-tag").filter({ hasText: "Group: outside" })).toBeVisible();
  await expect(page.getByText("1 event", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Pick a day/ }).click();
  const calendar = page.getByTestId("event-activity-calendar");
  await expect(calendar).toBeVisible();
  await expect
    .poll(() => mock.summaryUrls.some((u) => u.startsWith("/api/recordings/summary") && u.includes("groups=outside")))
    .toBe(true);
  // Only the front camera (in group outside) has a recording marker.
  await expect(calendar.locator(`[data-calendar-day="${todayKey}"]`)).toHaveAttribute("data-calendar-recordings", "true");
  await expect(calendar.locator(`[data-calendar-day="${yesterdayKey}"]`)).toHaveAttribute("data-calendar-recordings", "false");
  await expect(calendar.locator(`[data-calendar-day="${yesterdayKey}"]`)).toHaveAttribute("data-calendar-events", "0");
});

test("keeps long camera names on one line and scrolls the table at tablet width", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await mockEvents(page, { events: [{ ...person, id: "tablet-1", camera: "front_yard", label: "person" }] });
  await page.goto("/aerie/#/events");
  const rowLoc = row(page, "front_yard");
  await expect(rowLoc).toBeVisible();
  const name = rowLoc.locator("td").nth(2).locator(".ant-typography").first();
  await expect(name).toHaveText("front_yard");
  expect(await name.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
  const box = (await name.boundingBox())!;
  expect(box.height).toBeLessThan(26);
  const scrolls = await page.evaluate(() => {
    const el = document.querySelector(".ant-table-content") as HTMLElement | null;
    return el ? el.scrollWidth > el.clientWidth : false;
  });
  expect(scrolls).toBe(true);
});

test("Open in Playback keeps day and at on the same configured day just after midnight", async ({ page }) => {
  const ui = { timezone: "America/New_York", time_format: "24hour", time_style: "medium", date_style: "medium" };
  const dayStart = Date.UTC(2026, 11, 20, 5, 0, 0) / 1000; // 2026-12-20 00:00 in New York
  const midnightEvent: EventItem = {
    ...person,
    id: "midnight-1",
    camera: "front",
    label: "person",
    start_time: dayStart + 2,
    end_time: dayStart + 60,
  };
  await mockEvents(page, { events: [midnightEvent], config: { ...DEFAULT_CONFIG, ui } });
  await page.goto("/aerie/#/events?event=midnight-1");
  const drawer = page.locator(".ant-drawer-open");
  await expect(drawer).toBeVisible();
  const link = drawer.getByRole("link", { name: /Open in Playback/ });
  await expect(link).toHaveAttribute("href", `#/playback?camera=front&day=2026-12-20&at=${dayStart}`);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`#/playback\\?camera=front&day=2026-12-20&at=${dayStart}$`));
  await expect(page.locator(".ant-picker input").first()).toHaveValue("2026-12-20");
});
