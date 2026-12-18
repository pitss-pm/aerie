// Faces page end to end: the nav entry, library hero/stats/search, person
// detail deep links with live tiles and recordings on top, clip modal, links
// into Live/Playback/Events, enroll with a photo, rename, delete confirmation,
// honest empty/error states, responsive layout and dark theme. The API is
// mocked per test; the shell is the real app.
import { expect, test, type Page } from "@playwright/test";

type Person = {
  id: string;
  name: string;
  known: boolean;
  face_count: number;
  event_count: number;
  first_seen: number;
  last_seen: number;
  cameras: string[];
  thumbnail_url: string;
};

type LiveItem = { camera: string; last_seen: number; event_id: string; thumbnail_url: string };

type Recording = {
  event_id: string;
  camera: string;
  start_time: number;
  end_time: number | null;
  score: number;
  label: string;
  thumbnail_url: string;
  snapshot_url: string;
  clip_url: string;
  vod_url: string;
};

type Detail = { person: Person; live: LiveItem[]; recordings: Recording[] };

type State = {
  people: Person[];
  details: Record<string, Detail>;
  listStatus: number;
  listMessage: string;
  detailStatus: number;
  detailMessage: string;
  postStatus: number;
  postMessage: string;
  putStatus: number;
  putMessage: string;
  deleteStatus: number;
  deleteMessage: string;
  requests: { method: string; path: string; body?: any }[];
};

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xq8WAAAAAElFTkSuQmCC",
  "base64",
);

function overviewBody() {
  return {
    node: "lab",
    mesh: false,
    settling: false,
    failure_timeout: 6,
    nodes: [],
    cameras: [],
    storage: {
      type: "s3",
      name: "S3 storage",
      total: 1e12,
      used: 2e9,
      recordings: 56,
      bytes: 2e9,
      queued: 0,
      failures: 0,
    },
    uploads: {},
    pool_version: 1,
    discovery: { auto: false, found: 0, added: 0 },
  };
}

function makeState(overrides: Partial<State> = {}): State {
  const now = Math.floor(Date.now() / 1000);
  const alex: Person = {
    id: "p1",
    name: "Alex",
    known: true,
    face_count: 12,
    event_count: 5,
    first_seen: now - 3 * 86400,
    last_seen: now - 300,
    cameras: ["front_yard", "drive"],
    thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg",
  };
  const unknown: Person = {
    id: "c1",
    name: "",
    known: false,
    face_count: 2,
    event_count: 1,
    first_seen: now - 7200,
    last_seen: now - 30,
    cameras: ["front_yard"],
    thumbnail_url: "/api/aerie/faces/c1/thumbnail.jpg",
  };
  const newer: Recording = {
    event_id: "ev-new",
    camera: "front_yard",
    start_time: now - 600,
    end_time: now - 582,
    score: 0.87,
    label: "person",
    thumbnail_url: "/api/aerie/events/ev-new/thumbnail.jpg",
    snapshot_url: "/api/aerie/events/ev-new/snapshot.jpg",
    clip_url: "/api/aerie/events/ev-new/clip.mp4",
    vod_url: "",
  };
  const older: Recording = {
    event_id: "ev-old",
    camera: "drive",
    start_time: now - 86400,
    end_time: now - 86400 + 42,
    score: 0.91,
    label: "person",
    thumbnail_url: "/api/aerie/events/ev-old/thumbnail.jpg",
    snapshot_url: "/api/aerie/events/ev-old/snapshot.jpg",
    clip_url: "/api/aerie/events/ev-old/clip.mp4",
    vod_url: "",
  };
  return {
    people: [alex, unknown],
    details: {
      p1: {
        person: alex,
        live: [
          {
            camera: "front_yard",
            last_seen: now - 20,
            event_id: "ev-new",
            thumbnail_url: "/api/aerie/events/ev-new/thumbnail.jpg",
          },
        ],
        recordings: [older, newer],
      },
      c1: { person: unknown, live: [], recordings: [] },
    },
    listStatus: 200,
    listMessage: "faces backend down",
    detailStatus: 200,
    detailMessage: "person backend down",
    postStatus: 200,
    postMessage: "enroll refused",
    putStatus: 200,
    putMessage: "rename refused",
    deleteStatus: 200,
    deleteMessage: "delete refused",
    requests: [],
    ...overrides,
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

    if (path === "/api/aerie/overview") return route.fulfill({ json: overviewBody() });
    if (path === "/api/health") return route.fulfill({ json: { status: "ok", node: "lab" } });
    if (path === "/api/cameras") return route.fulfill({ json: [] });
    if (path === "/api/config") return route.fulfill({ json: {} });
    if (path === "/api/labels") return route.fulfill({ json: [] });
    if (/^\/api\/(aerie\/faces|aerie\/events)\/[^/]+\/(thumbnail|snapshot)\.jpg$/.test(path)) {
      return route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG });
    }
    if (path === "/api/aerie/faces" && method === "GET") {
      if (state.listStatus !== 200) {
        return route.fulfill({ status: state.listStatus, json: { message: state.listMessage } });
      }
      return route.fulfill({ json: { people: state.people } });
    }
    if (path === "/api/aerie/faces" && method === "POST") {
      if (state.postStatus !== 200 && state.postStatus !== 201) {
        return route.fulfill({ status: state.postStatus, json: { message: state.postMessage } });
      }
      const name = typeof body?.name === "string" ? body.name : "Person";
      const now = Math.floor(Date.now() / 1000);
      const id = `new-${state.people.length + 1}`;
      const person: Person = {
        id,
        name,
        known: true,
        face_count: 1,
        event_count: 0,
        first_seen: now,
        last_seen: now,
        cameras: [],
        thumbnail_url: "",
      };
      state.people = [...state.people, person];
      state.details[id] = { person, live: [], recordings: [] };
      return route.fulfill({ status: 201, json: { success: true, person } });
    }
    const match = /^\/api\/aerie\/faces\/([^/]+)$/.exec(path);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === "GET") {
        if (state.detailStatus !== 200) {
          return route.fulfill({ status: state.detailStatus, json: { message: state.detailMessage } });
        }
        const detail = state.details[id];
        if (!detail) return route.fulfill({ status: 404, json: { message: "Person not found." } });
        return route.fulfill({ json: detail });
      }
      if (method === "PUT") {
        if (state.putStatus !== 200) {
          return route.fulfill({ status: state.putStatus, json: { message: state.putMessage } });
        }
        const name = typeof body?.name === "string" ? body.name : "";
        state.people = state.people.map((p) => (p.id === id ? { ...p, name, known: name.trim() !== "" } : p));
        if (state.details[id]) {
          state.details[id] = {
            ...state.details[id],
            person: { ...state.details[id].person, name, known: name.trim() !== "" },
          };
        }
        return route.fulfill({ json: { success: true } });
      }
      if (method === "DELETE") {
        if (state.deleteStatus !== 200) {
          return route.fulfill({ status: state.deleteStatus, json: { message: state.deleteMessage } });
        }
        state.people = state.people.filter((p) => p.id !== id);
        delete state.details[id];
        return route.fulfill({ json: { success: true } });
      }
    }
    return route.fulfill({ status: 404, json: { message: `unmocked ${method} ${path}` } });
  });
}

async function contrastOf(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return { ratio: 0, color: "missing", bg: "missing" };
    const parse = (value: string) => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const lum = (c: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const fg = parse(getComputedStyle(el).color);
    let node: HTMLElement | null = el;
    let bg = null as ReturnType<typeof parse>;
    while (node && !bg) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a >= 0.99) bg = c;
      node = node.parentElement;
    }
    if (!fg || !bg) return { ratio: 0, color: getComputedStyle(el).color, bg: bg ? "found" : "missing" };
    const l1 = lum(fg);
    const l2 = lum(bg);
    return {
      ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      color: getComputedStyle(el).color,
      bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
    };
  }, selector);
}

test("the Faces page shows the library, stats, search and active nav entry", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await page.goto("/aerie/#/faces");

  await expect(page).toHaveTitle("Faces - Aerie");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Faces", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Faces", exact: true })).toHaveClass(/ant-menu-item-selected/);
  await expect(page.getByRole("heading", { level: 1, name: "Face library" })).toBeVisible();

  const stats = page.getByLabel("Face library summary");
  for (const [label, value] of [
    ["Known people", "1"],
    ["Unknown clusters", "1"],
    ["Faces indexed", "14"],
    ["Events indexed", "6"],
  ] as const) {
    const item = stats.locator(".faces-stat").filter({ hasText: label });
    await expect(item).toContainText(value);
  }

  const alex = page.getByRole("article", { name: "Person Alex" });
  await expect(alex).toBeVisible();
  await expect(alex).toContainText("Known");
  await expect(alex).toContainText("12 faces");
  await expect(alex).toContainText("5 events");
  await expect(alex).toContainText("Front Yard");
  await expect(alex).toContainText("Drive");
  const alexImg = alex.getByRole("img", { name: "Alex face" });
  await expect(alexImg).toHaveAttribute("src", "/api/aerie/faces/p1/thumbnail.jpg");
  await expect.poll(() => alexImg.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const unknown = page.getByRole("article", { name: "Person Unknown" });
  await expect(unknown).toBeVisible();
  await expect(unknown.locator(".faces-badge")).toHaveText("Unknown");

  // Search by camera and by "unknown"; clearing brings everyone back.
  const search = page.getByLabel("Search faces");
  await search.fill("drive");
  await expect(alex).toBeVisible();
  await expect(unknown).toHaveCount(0);
  await search.fill("unknown");
  await expect(alex).toHaveCount(0);
  await expect(unknown).toBeVisible();
  await search.fill("nobody");
  await expect(page.getByText(/No faces match/)).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(alex).toBeVisible();
  await expect(unknown).toBeVisible();

  // Refresh re-reads the library.
  await page.getByRole("button", { name: "Refresh faces" }).click();
  await expect(alex).toBeVisible();

  // A card opens the person view and Back returns to the library.
  await page.getByRole("link", { name: "Open Alex" }).click();
  await expect(page).toHaveURL(/#\/faces\?person=p1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Alex" })).toBeVisible();
  await page.getByRole("button", { name: /Back to library/ }).click();
  await expect(page).toHaveURL(/#\/faces$/);
  await expect(page.getByRole("heading", { level: 1, name: "Face library" })).toBeVisible();
  await expect(alex).toBeVisible();
});

test("a person deep link shows live streams on top, recordings with clip modal and page links", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await page.goto("/aerie/#/faces?person=p1");

  await expect(page).toHaveTitle("Faces - Aerie");
  await expect(page.getByRole("heading", { level: 1, name: "Alex" })).toBeVisible();
  await expect(page.locator(".faces-badge.is-known")).toHaveText("Known");
  await expect(page.locator(".faces-person-stats")).toContainText("12");
  await expect(page.locator(".faces-person-stats")).toContainText("5");

  const live = page.getByRole("region", { name: "Live streams" });
  const recordings = page.getByRole("region", { name: "Recordings" });
  await expect(live).toBeVisible();
  await expect(recordings).toBeVisible();
  const liveBox = await live.boundingBox();
  const recordingsBox = await recordings.boundingBox();
  expect(liveBox!.y).toBeLessThan(recordingsBox!.y);

  const tile = live.getByRole("article", { name: "Live on Front Yard" });
  await expect(tile).toBeVisible();
  await expect(tile).toContainText("Live now");
  await expect(tile).toContainText("Front Yard");
  await expect(tile.locator("video")).toHaveCount(1);
  await expect(tile.locator(".faces-live-backdrop")).toHaveAttribute("src", "/api/aerie/events/ev-new/thumbnail.jpg");
  await expect(tile.getByRole("link", { name: "Open in Live" })).toHaveAttribute("href", /#\/\?camera=front_yard$/);

  const cards = recordings.locator(".faces-recording-card");
  await expect(cards).toHaveCount(2);
  // Recordings are sorted newest first even though the API listed the older one first.
  await expect(cards.nth(0).getByRole("heading", { name: "Front Yard" })).toBeVisible();
  await expect(cards.nth(1).getByRole("heading", { name: "Drive" })).toBeVisible();

  const newest = cards.nth(0);
  await expect(newest).toContainText("Face match 87%");
  await expect(newest).toContainText("18s");
  await expect(newest).toContainText("person");
  const download = newest.getByRole("link", { name: /Download clip/ });
  await expect(download).toHaveAttribute("href", "/api/aerie/events/ev-new/clip.mp4");
  await expect(download).toHaveAttribute("download", "");
  const snapshot = newest.getByRole("link", { name: /Snapshot/ });
  await expect(snapshot).toHaveAttribute("href", "/api/aerie/events/ev-new/snapshot.jpg");
  await expect(snapshot).toHaveAttribute("target", "_blank");
  const playback = newest.getByRole("link", { name: /Open in Playback/ });
  const playbackHref = await playback.getAttribute("href");
  expect(playbackHref).toMatch(/#\/playback\?camera=front_yard&day=\d{4}-\d{2}-\d{2}&at=\d+$/);
  await expect(newest.getByRole("link", { name: /Open event/ })).toHaveAttribute("href", /#\/events\?event=ev-new$/);

  // Play clip opens the MP4 in a modal.
  await newest.getByRole("button", { name: /Play clip/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Clip · Front Yard");
  const video = dialog.locator('video[data-clip-player="mp4"]');
  await expect(video).toHaveAttribute("src", "/api/aerie/events/ev-new/clip.mp4");
  await expect(video).toHaveAttribute("poster", "/api/aerie/events/ev-new/snapshot.jpg");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // Reload keeps the deep link; the /faces/:id form works too.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Alex" })).toBeVisible();
  await page.goto("/aerie/#/faces/p1");
  await expect(page.getByRole("heading", { level: 1, name: "Alex" })).toBeVisible();
  await page.getByRole("button", { name: /Back to library/ }).click();
  await expect(page).toHaveURL(/#\/faces$/);
  await expect(page.getByRole("heading", { level: 1, name: "Face library" })).toBeVisible();
});

test("adds a person with a photo, renames them and deletes with confirmation", async ({ page }) => {
  const state = makeState();
  await mockApi(page, state);
  await page.goto("/aerie/#/faces");
  await expect(page.getByRole("article", { name: "Person Alex" })).toBeVisible();

  // Add person: empty name is rejected, a PNG is previewed and posted as a data URL.
  await page.getByRole("button", { name: "Add person" }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Add person/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a name");
  expect(state.requests.filter((r) => r.method === "POST")).toHaveLength(0);

  await dialog.getByLabel("Name", { exact: true }).fill("Sam");
  await dialog.locator("#face-enroll-photo").setInputFiles({
    name: "sam.png",
    mimeType: "image/png",
    buffer: TINY_PNG,
  });
  await expect(dialog.getByAltText("Selected face preview")).toBeVisible();
  await expect(dialog.getByText("sam.png")).toBeVisible();
  await dialog.getByRole("button", { name: /Add person/ }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("Added Sam.")).toBeVisible();
  await expect(page.getByRole("article", { name: "Person Sam" })).toBeVisible();
  const posts = state.requests.filter((r) => r.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0].path).toBe("/api/aerie/faces");
  expect(posts[0].body.name).toBe("Sam");
  expect(posts[0].body.image).toMatch(/^data:image\/png;base64,/);

  // Rename the new person.
  await page.getByRole("button", { name: "Rename Sam" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Sam");
  await dialog.getByLabel("Name", { exact: true }).fill("Samuel");
  await dialog.getByRole("button", { name: "Save name" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Renamed to Samuel.")).toBeVisible();
  await expect(page.getByRole("article", { name: "Person Samuel" })).toBeVisible();
  expect(state.requests.find((r) => r.method === "PUT")).toMatchObject({
    path: `/api/aerie/faces/${state.people[state.people.length - 1].id}`,
    body: { name: "Samuel" },
  });

  // Delete asks for confirmation, then removes the person from the library.
  await page.getByRole("button", { name: "Delete Samuel" }).click();
  const pop = page.locator(".ant-popconfirm:not(.ant-popover-hidden)");
  await expect(pop).toContainText("Delete Samuel?");
  await pop.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Deleted Samuel.")).toBeVisible();
  await expect(page.getByRole("article", { name: "Person Samuel" })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Person Alex" })).toBeVisible();
  expect(state.requests.filter((r) => r.method === "DELETE")).toHaveLength(1);
});

test("empty and error states are honest with retry, and missing people explain themselves", async ({ page }) => {
  // Empty library.
  const empty = makeState({ people: [], details: {} });
  await mockApi(page, empty);
  await page.goto("/aerie/#/faces");
  await expect(page.getByText("No faces detected yet")).toBeVisible();
  await expect(page.getByText(/Faces appear here after detections with people are analysed/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add person" }).first()).toBeVisible();

  // Library read error with Try again.
  const state = makeState({ listStatus: 500 });
  await page.unroute("**/api/**");
  await mockApi(page, state);
  await page.reload();
  await expect(page.getByText("Faces could not be read")).toBeVisible();
  await expect(page.getByText("faces backend down")).toBeVisible();
  state.listStatus = 200;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("article", { name: "Person Alex" })).toBeVisible();

  // A deep link to a person that no longer exists.
  await page.goto("/aerie/#/faces?person=gone");
  await expect(page.getByText("This person could not be read")).toBeVisible();
  await expect(page.getByText("Person not found.")).toBeVisible();
  await page.getByRole("button", { name: /Back to library/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Face library" })).toBeVisible();
});

test("dark theme keeps face cards readable with WCAG AA text contrast", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("aerie-ui-theme", "dark"));
  const state = makeState();
  await mockApi(page, state);
  await page.goto("/aerie/#/faces");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("article", { name: "Person Alex" })).toBeVisible();

  for (const selector of [".faces-card-name", ".faces-card-meta", ".faces-badge.is-known", ".faces-badge.is-unknown", ".faces-cam-chip"]) {
    const result = await contrastOf(page, selector);
    expect(result.ratio, `${selector}: ${JSON.stringify(result)}`).toBeGreaterThanOrEqual(4.5);
  }
});

test.describe("mobile faces", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("390px stacks the library and person view without horizontal overflow", async ({ page }) => {
    const state = makeState();
    await mockApi(page, state);
    await page.goto("/aerie/#/faces");
    await expect(page.getByRole("article", { name: "Person Alex" })).toBeVisible();

    const overflow = () =>
      page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - window.innerWidth,
        pane: (() => {
          const el = document.querySelector(".app-content") as HTMLElement | null;
          return el ? el.scrollWidth - el.clientWidth : 0;
        })(),
      }));
    let o = await overflow();
    expect(o.doc).toBeLessThanOrEqual(0);
    expect(o.pane).toBeLessThanOrEqual(0);
    await expect(page.getByRole("button", { name: "Add person" })).toBeVisible();
    await expect(page.getByLabel("Search faces")).toBeVisible();

    await page.getByRole("link", { name: "Open Alex" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Alex" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Live streams" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Recordings" })).toBeVisible();
    o = await overflow();
    expect(o.doc).toBeLessThanOrEqual(0);
    expect(o.pane).toBeLessThanOrEqual(0);
    // The recording actions wrap inside the pane.
    await expect(page.getByRole("link", { name: /Open in Playback/ }).first()).toBeVisible();
  });
});
