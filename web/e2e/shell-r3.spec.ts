// Round 3 Shell audit gaps: Settings/StatusBar sync, router-aware page query
// state, safe login next paths, Settings 401 handling, page titles, contrast
// tokens, static status bar links and the Detection shell seam. Every test
// mocks the API so it is deterministic on the built app (Docker e2e or lab).
import { expect, test, type Page } from "@playwright/test";

const MB = 1 << 20;
const GB = 1e9;

const overview = {
  node: "lab",
  mesh: false,
  settling: false,
  failure_timeout: 6,
  nodes: [
    {
      id: "lab",
      self: true,
      up: 2000,
      seen: 0,
      weight: 32,
      mem_budget: 5e9,
      leader: true,
      platform: "linux",
      load: {
        cores: 8,
        cpu: 18.4,
        own: 16.2,
        net_in: 600_000,
        net_out: 10_300_000,
        disk_read: 0,
        disk_write: 31_000,
        mem_used: 747e6,
        pressure: false,
        upload: 0,
        received: 418e6,
        sent: 326e6,
        disk_total: 200e9,
        disk_free: 6e9,
        cameras: { front: 600_000 },
      },
    },
  ],
  cameras: [{ name: "front", motion: true }],
  storage: { type: "s3", name: "S3 storage", detail: "lab", total: 5.5e12, used: 110e9, recordings: 748, bytes: 1, queued: 1, failures: 0 },
  uploads: {},
  pool_version: 6,
  discovery: { auto: false, found: 0, added: 0 },
};

function makeSettings() {
  return {
    storage: "s3",
    kinds: [
      { type: "s3", prefix: "", endpoint: "http://127.0.0.1:9218", region: "", bucket: "aerie", path_style: true, has: ["access_key", "secret_key"] },
      { type: "disk", prefix: "", path: "/mnt/disk1" },
    ],
    disks: [{ path: "/mnt/disk1", total: 100 * GB, free: 60 * GB }],
    memory: { min: 64 * MB, max: 256 * MB, percent: 50, chunk: 1024 * 1024 },
    recording: { segment: 5, hot_window: 120 },
    recording_mixed: false,
    cameras: [{ name: "front", hot_window: 120, max_pending: 0, here: true, memory: 2 * MB, pending: 0, segments: 2, pending_segments: 0 }],
    files: { min_size: 8 * MB, max_wait: 60 },
    limits: { max_rate: 0, concurrency: 4 },
    system: { total: 8 * 1024 * MB, available: 4 * 1024 * MB, budget: 512 * MB, used: 128 * MB, rate: 2_000_000 },
    persistent: true,
    mesh: false,
    extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: { front: true } },
  };
}

function makeRetention() {
  return {
    settings: { enabled: false, days: 30, max_size: 0, min_free: 0, quiet_days: 0, camera_days: {} },
    storage: {
      supported: true,
      ready: true,
      recordings: 1234,
      bytes: 1_200_000_000,
      cameras: { front: { recordings: 1234, bytes: 1_200_000_000, oldest: "2026-12-01T10:00:00Z" } },
      quota_total: 10 * GB,
      quota_used: 4 * GB,
    },
    cameras: ["front"],
  };
}

function makeDiscovery() {
  return { auto: false, scanning: false, last: "2026-12-22T10:00:00Z", found: [], added: [] };
}

function makeConfig() {
  return {
    ui: { time_format: "24hour", timezone: "UTC" },
    cameras: {
      front: {
        name: "front",
        enabled: true,
        detect: { enabled: true, width: 1280, height: 720, fps: 5 },
        motion: { enabled: true, threshold: 30, contour_area: 10, improve_contrast: true, frame_height: 100, mask: "" },
        record: { enabled: true, retain: { days: 7, mode: "motion" } },
        snapshots: { enabled: true, clean_copy: true, bounding_box: true, timestamp: false, quality: 70 },
        review: { alerts: { enabled: true, labels: ["person", "car"], required_zones: [] }, detections: { enabled: true, required_zones: [] } },
        audio: { enabled: false },
        objects: { track: ["person"], mask: "" },
        zones: { yard: { objects: ["person"], color: [255, 0, 0], coordinates: [[0, 0], [1, 0], [1, 1], [0, 1]] } },
        ffmpeg: { inputs: [{ path: "rtsp://127.0.0.1:8554/front", roles: ["record", "detect"] }] },
      },
    },
    detectors: { cpu1: {} },
    model: { model_type: "ssd", width: 320, height: 320 },
    semantic_search: { enabled: false },
    face_recognition: { enabled: false },
    lpr: { enabled: false },
    classification: { bird: { enabled: false, threshold: 0.9 } },
    genai: { enabled: false },
    plus: { enabled: false },
    notifications: { enabled: false },
    camera_groups: {},
    zones: {},
  };
}

const EVENT = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: null,
  start_time: 1_700_000_000,
  end_time: 1_700_000_010,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

async function mockShell(page: Page, options: { overview?: unknown; failOverview?: boolean; events?: unknown[] } = {}) {
  await page.route("**/api/aerie/overview", (route) =>
    route.fulfill(options.failOverview ? { status: 500, json: { message: "down" } } : { json: options.overview ?? overview }),
  );
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "lab" } }));
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
  await page.route("**/api/labels", (route) => route.fulfill({ json: ["person", "car"] }));
  await page.route("**/api/sub_labels", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/config", (route) => route.fulfill({ json: makeConfig() }));
  await page.route(/\/api\/events(\?.*)?$/, (route) => {
    const list = options.events ?? [];
    return route.fulfill({ json: list, headers: { "X-Total-Count": String(list.length) } });
  });
  await page.route(/\/api\/events\/summary(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/recordings\/summary(\?.*)?$/, (route) => route.fulfill({ json: {} }));
  await page.route(/\/api\/front\/recordings(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/front\/recordings\/summary(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/review\/activity\/motion(\?.*)?$/, (route) => route.fulfill({ json: [] }));
  await page.route("**/api/aerie/settings", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: makeSettings() }) : route.fulfill({ json: { success: true } }),
  );
  await page.route("**/api/aerie/retention", (route) => route.fulfill({ json: makeRetention() }));
  await page.route("**/api/aerie/discovery", (route) => route.fulfill({ json: makeDiscovery() }));
  await page.route("**/api/users", (route) => route.fulfill({ json: [{ username: "admin", role: "admin" }] }));
  await page.route("**/api/profile", (route) => route.fulfill({ json: { username: "admin", role: "admin" } }));
  await page.route("**/api/version", (route) => route.fulfill({ contentType: "text/plain", body: "0.16.3-aerie" }));
  await page.route("**/api/aerie/stats", (route) =>
    route.fulfill({
      json: {
        node: "lab",
        pool_version: 6,
        memory: { budget: 256 * MB, used: 64 * MB, min: 64 * MB, max: 256 * MB, pressure: false },
        buffer: { used: 30 * MB, evicted_from_hot_window: 0, evicted_before_upload: 0 },
        upload: { sink: "s3://aerie", queued: 0, in_flight: 0, uploaded: 10, bytes: 100, failures: 0 },
        archive: { supported: true, ready: true, recordings: 5, bytes: 90 * MB },
        cameras: [{ name: "front", active: true, owner: "lab", fps: 25 }],
      },
    }),
  );
}

function nav(page: Page) {
  return page.getByRole("navigation", { name: "Main navigation" });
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
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return { ratio, color: getComputedStyle(el).color, bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})` };
  }, selector);
}

function parseRgb(value: string) {
  const hex = value.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`not a colour: ${value}`);
  const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}
function ratioOf(fg: string, bg: string) {
  const lum = (c: { r: number; g: number; b: number }) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const a = lum(parseRgb(fg));
  const b = lum(parseRgb(bg));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test.describe("SHELL-R3-1 status bar and rail Settings links", () => {
  test("bar Storage/Memory links switch the visible Settings tab on Settings and the rail link returns to Storage", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/#/settings?tab=memory");
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
    await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");

    const bar = page.getByRole("status", { name: "System status" });
    await bar.locator("a").nth(0).click();
    await expect(page).toHaveURL(/#\/settings\?tab=storage$/);
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
    await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Where recordings are stored")).toBeVisible();

    await bar.locator("a").nth(1).click();
    await expect(page).toHaveURL(/#\/settings\?tab=memory$/);
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
    await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");

    await page.goto("/aerie/#/settings?tab=features");
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-features");
    await nav(page).getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
    await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
  });

  test("bar links respect unsaved Settings drafts and keep the URL with the visible view", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/#/settings");
    const minSize = page.getByLabel("Smallest file to upload");
    await minSize.fill("16");
    await page.getByRole("status", { name: "System status" }).locator("a").nth(1).click();
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-storage");
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(minSize).toHaveValue("16");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(minSize).toHaveValue("16");

    await page.getByRole("status", { name: "System status" }).locator("a").nth(1).click();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(page).toHaveURL(/#\/settings\?tab=memory$/);
    await expect(page.locator(".settings-panel")).toHaveAttribute("id", "settings-panel-memory");
    await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
  });
});

test.describe("SHELL-R3-2 active rail re-click resets page query state", () => {
  test("Events filters clear when the active rail Events link is clicked", async ({ page }) => {
    await mockShell(page, { events: [EVENT] });
    await page.goto("/aerie/#/events?cameras=front&labels=person");
    await expect(page.getByText("Camera: front")).toBeVisible();
    await expect(page.getByText("Label: person")).toBeVisible();
    await nav(page).getByRole("link", { name: "Events", exact: true }).click();
    await expect(page).toHaveURL(/#\/events$/);
    await expect(page.getByText("Camera: front")).toHaveCount(0);
    await expect(page.getByText("Label: person")).toHaveCount(0);
  });

  test("Review filters clear when the active rail Review link is clicked", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/#/review?cameras=front&q=truck");
    await expect(page.getByLabel("Search events")).toHaveValue("truck");
    await expect(page.getByLabel("2 filters active")).toBeVisible();
    await nav(page).getByRole("link", { name: "Review", exact: true }).click();
    await expect(page).toHaveURL(/#\/review$/);
    await expect(page.getByLabel("Search events")).toHaveValue("");
    await expect(page.getByLabel("No filters active")).toBeVisible();
  });

  test("Playback returns to today's default camera when the active rail Playback link is clicked", async ({ page }) => {
    await mockShell(page);
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await page.goto(`/aerie/#/playback?camera=front&day=${yesterday}&filter=motion`);
    const picker = page.getByLabel("Pick a day");
    await expect(picker).toHaveValue(yesterday);
    await nav(page).getByRole("link", { name: "Playback", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/playback\\?camera=front&day=${today}$`));
    await expect(picker).toHaveValue(today);
  });

  test("System view returns to the overview when the active rail System link is clicked", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/#/system?view=logs");
    await expect(page).toHaveTitle("Logs - Aerie");
    await nav(page).getByRole("link", { name: "System", exact: true }).click();
    await expect(page).toHaveURL(/#\/system$/);
    await expect(page).toHaveTitle("General Stats - Aerie");
  });
});

test.describe("SHELL-R3-3 safe login next paths", () => {
  test("backslash and protocol-relative next paths fall back to /aerie/, valid local next still works", async ({ page }) => {
    await page.route("**/api/login", (route) => route.fulfill({ status: 200, json: { success: true } }));
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    for (const next of ["/\\evil.example/after-login", "//evil.example/after-login", "https://evil.example/"]) {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await page.getByLabel("Password (API token)").fill("secret-token");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL(/\/aerie\/$/);
    }
    await page.goto(`/login?next=${encodeURIComponent("/aerie/#/events")}`);
    await page.getByLabel("Password (API token)").fill("secret-token");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/aerie\/#\/events$/);
  });
});

test.describe("SHELL-R3-4 Settings 401 handling", () => {
  test("Settings and Debug 401s redirect once to /login preserving the deep link as next", async ({ page }) => {
    let loginLoads = 0;
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/health") return route.fulfill({ json: { status: "ok", node: "lab" } });
      if (path === "/api/version") return route.fulfill({ status: 401, json: { message: "unauthorized" } });
      if (path.startsWith("/api/aerie/settings") || path === "/api/aerie/retention" || path === "/api/aerie/discovery" || path === "/api/config" || path === "/api/labels" || path === "/api/users" || path === "/api/profile") {
        return route.fulfill({ status: 401, json: { message: "unauthorized" } });
      }
      return route.fulfill({ status: 401, json: { message: "unauthorized" } });
    });
    await page.route("**/login**", async (route) => {
      loginLoads += 1;
      await route.fulfill({ contentType: "text/html", body: "<html><body><h1>Sign in</h1></body></html>" });
    });

    await page.goto("/aerie/#/settings?tab=memory");
    await expect(page).toHaveURL(/\/login\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/aerie/#/settings?tab=memory");
    expect(loginLoads).toBe(1);

    // Debug's direct /api/version fetch uses the same redirectToLogin seam.
    await page.unroute("**/api/**");
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/health") return route.fulfill({ json: { status: "ok", node: "lab" } });
      if (path === "/api/aerie/settings") return route.fulfill({ json: makeSettings() });
      if (path === "/api/aerie/retention") return route.fulfill({ json: makeRetention() });
      if (path === "/api/aerie/discovery") return route.fulfill({ json: makeDiscovery() });
      if (path === "/api/config") return route.fulfill({ json: makeConfig() });
      if (path === "/api/labels") return route.fulfill({ json: ["person", "car"] });
      if (path === "/api/version") return route.fulfill({ status: 401, json: { message: "unauthorized" } });
      return route.fulfill({ json: {} });
    });
    await page.goto("/aerie/#/settings?page=debug&camera=front");
    await expect(page).toHaveURL(/\/login\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/aerie/#/settings?page=debug&camera=front");
  });
});

test.describe("SHELL-R3-5 per-page document titles", () => {
  test("every route has a distinct title on direct load and rail navigation, and back/forward restores it", async ({ page }) => {
    await mockShell(page, { events: [EVENT] });
    const titles: Array<[string, string]> = [
      ["/", "Live - Aerie"],
      ["/events", "Events - Aerie"],
      ["/playback", "Playback - Aerie"],
      ["/review", "Review - Aerie"],
      ["/detection", "Detection - Aerie"],
      ["/system", "General Stats - Aerie"],
      ["/mesh", "Mesh - Aerie"],
      ["/settings", "Settings - Aerie"],
    ];
    for (const [route, title] of titles) {
      await page.goto(`/aerie/#${route}`);
      await expect(page).toHaveTitle(title);
    }
    await page.goto("/aerie/");
    await expect(page).toHaveTitle("Live - Aerie");
    for (const name of ["Events", "Playback", "Review", "Detection", "System", "Mesh", "Settings"]) {
      await nav(page).getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveTitle(`${name === "System" ? "General Stats" : name} - Aerie`);
    }
    await page.goBack();
    await expect(page).toHaveTitle("Mesh - Aerie");
    await page.goBack();
    await expect(page).toHaveTitle("General Stats - Aerie");

    await page.goto("/aerie/#/does-not-exist");
    await expect(page).toHaveTitle("Page not found - Aerie");
    await page.getByRole("link", { name: "Go to Live" }).click();
    await expect(page).toHaveTitle("Live - Aerie");

    await page.goto("/aerie/#/?camera=front");
    await expect(page).toHaveTitle("Front - Live - Aerie");
  });
});

test.describe("SHELL-R3-6/7/8 contrast in light and dark", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`${theme} theme status bar, filled controls, focus ring, placeholders, secondary text and tags clear WCAG AA`, async ({ page }) => {
      await page.addInitScript((mode) => localStorage.setItem("aerie-ui-theme", mode), theme);
      await mockShell(page, { events: [EVENT] });

      // Status bar healthy + bad disk item.
      await page.goto("/aerie/#/events");
      await expect(page.locator(".statusbar-health.ok")).toBeVisible();
      const barBg = await page.locator(".statusbar").evaluate((el) => getComputedStyle(el).backgroundColor);
      const ok = await contrastOf(page, ".statusbar-health.ok");
      expect(ok.ratio, `status ok ${JSON.stringify(ok)}`).toBeGreaterThanOrEqual(4.5);
      const bad = await contrastOf(page, ".statusbar-item.bad");
      expect(bad.ratio, `status bad ${JSON.stringify(bad)}`).toBeGreaterThanOrEqual(4.5);
      expect(ok.bg).toBe(barBg);

      // Filled controls: active rail link, primary button, switch, Settings tab.
      const activeRail = await contrastOf(page, ".rail-link[aria-current='page']");
      expect(activeRail.ratio, `active rail ${JSON.stringify(activeRail)}`).toBeGreaterThanOrEqual(4.5);
      await page.goto("/aerie/#/settings?tab=memory");
      await expect(page.locator(".settings-nav-tab.is-active")).toBeVisible();
      const activeTab = await contrastOf(page, ".settings-nav-tab.is-active");
      expect(activeTab.ratio, `active settings tab ${JSON.stringify(activeTab)}`).toBeGreaterThanOrEqual(4.5);
      const primary = await contrastOf(page, ".ant-btn-primary");
      expect(primary.ratio, `primary button ${JSON.stringify(primary)}`).toBeGreaterThanOrEqual(4.5);
      await page.goto("/aerie/#/settings");
      await expect(page.locator(".ant-switch.ant-switch-checked").first()).toBeVisible();
      const switchInfo = await page.evaluate(() => {
        const el = document.querySelector(".ant-switch.ant-switch-checked");
        if (!el) return null;
        const card = el.closest(".ant-card") ?? document.body;
        return { track: getComputedStyle(el).backgroundColor, surface: getComputedStyle(card).backgroundColor };
      });
      expect(switchInfo, "a checked switch is visible on Settings").not.toBeNull();
      expect(ratioOf(switchInfo!.track, switchInfo!.surface), `switch ${JSON.stringify(switchInfo)}`).toBeGreaterThanOrEqual(3);

      // Focus ring token against the shell surface.
      const ring = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const ringColor = root.getPropertyValue("--focus-ring").trim();
        const bg = getComputedStyle(document.body).backgroundColor;
        return { ringColor, bg };
      });
      expect(ratioOf(ring.ringColor, ring.bg), `focus ring ${JSON.stringify(ring)}`).toBeGreaterThanOrEqual(3);

      // Placeholders and secondary text on Events and Review.
      await page.goto("/aerie/#/events");
      await expect(page.locator(".ant-select-placeholder").first()).toBeVisible();
      const placeholder = await contrastOf(page, ".ant-select-placeholder");
      expect(placeholder.ratio, `select placeholder ${JSON.stringify(placeholder)}`).toBeGreaterThanOrEqual(4.5);
      const inputPlaceholder = await page.locator("input[placeholder]").first().evaluate((el) => getComputedStyle(el, "::placeholder").color);
      expect(inputPlaceholder).not.toBe("rgba(0, 0, 0, 0.25)");
      await page.goto("/aerie/#/review");
      const secondary = await contrastOf(page, ".ant-typography-secondary");
      expect(secondary.ratio, `secondary text ${JSON.stringify(secondary)}`).toBeGreaterThanOrEqual(4.5);

      // Status and preset tags on System.
      await page.goto("/aerie/#/system");
      await expect(page.locator(".ant-tag").first()).toBeVisible();
      const tagSelectors = [
        ".ant-tag-blue",
        ".ant-tag-geekblue",
        ".ant-tag-success",
        ".ant-tag-processing",
        ".ant-tag-gold",
        ".ant-tag-warning",
      ];
      let checked = 0;
      for (const selector of tagSelectors) {
        if ((await page.locator(selector).count()) === 0) continue;
        const tag = await contrastOf(page, selector);
        expect(tag.ratio, `tag ${selector} ${JSON.stringify(tag)}`).toBeGreaterThanOrEqual(4.5);
        checked += 1;
      }
      expect(checked).toBeGreaterThanOrEqual(3);

      // Failing overview shows the warning state on the status bar.
      await page.unroute("**/api/aerie/overview");
      await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: { message: "down" } }));
      await page.goto("/aerie/#/mesh");
      await expect(page.locator(".statusbar-health.warn")).toBeVisible({ timeout: 5000 });
      const warn = await contrastOf(page, ".statusbar-health.warn");
      expect(warn.ratio, `status warn ${JSON.stringify(warn)}`).toBeGreaterThanOrEqual(4.5);
      const fail = await contrastOf(page, ".statusbar-item.bad");
      expect(fail.ratio, `status fail ${JSON.stringify(fail)}`).toBeGreaterThanOrEqual(4.5);
    });
  }
});

test.describe("SHELL-R3-10 status bar links", () => {
  test("the old /aerie/mesh address opens the app, whose Storage and Memory links open the Settings tabs", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/mesh");
    await expect(page).toHaveURL(/\/aerie\/#\/mesh$/);
    await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();

    const links = page.locator("#aerie-bar a");
    await expect(links.nth(0)).toHaveAttribute("href", "#/settings?tab=storage");
    await expect(links.nth(1)).toHaveAttribute("href", "#/settings?tab=memory");
    await links.nth(0).click();
    await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=storage$/);
    await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
    await page.goto("/aerie/mesh");
    await page.locator("#aerie-bar a").nth(1).click();
    await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=memory$/);
    await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");

    // A page outside /aerie/ still keeps the /settings#storage|memory links.
    await page.route("**/static-ui-page", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body><div id="pageRoot"></div><script src="/aerie/menu.js" defer></script></body></html>',
      }),
    );
    await page.goto("/static-ui-page");
    await expect(page.locator("#aerie-bar a").nth(0)).toHaveAttribute("href", "/settings#storage");
    await expect(page.locator("#aerie-bar a").nth(1)).toHaveAttribute("href", "/settings#memory");
  });
});

test.describe("Shell and Detection seam", () => {
  test("the nav lists all ten pages, Detection routes inside the shell and the status bar stays mounted", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/");
    const links = nav(page).getByRole("link");
    await expect(links).toHaveCount(10);
    expect(await links.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual([
      "Live",
      "Events",
      "Playback",
      "Review",
      "Detection",
      "Faces",
      "Workflows",
      "System",
      "Mesh",
      "Settings",
    ]);
    await nav(page).getByRole("link", { name: "Detection", exact: true }).click();
    await expect(page).toHaveURL(/#\/detection$/);
    await expect(page.getByRole("heading", { level: 1, name: "Detection" })).toBeVisible();
    await expect(page).toHaveTitle("Detection - Aerie");
    await expect(page.getByRole("status", { name: "System status" })).toBeVisible();
    await expect(page.locator(".statusbar")).toHaveCSS("height", "32px");
  });
});
