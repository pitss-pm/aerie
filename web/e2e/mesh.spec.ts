// The Mesh page: navigation, the populated wire map and tables, the
// works-alone empty state, reduced motion and a phone-sized viewport.
import { expect, test, type Page } from "@playwright/test";
import type { Overview } from "../src/pages/mesh/types";
import { emptyCamerasAsArrays } from "./support";

// meshOverview is a two-node mesh with traffic, queues, an upload in flight
// and one sent and one failed upload in the log.
function meshOverview(): Overview {
  const now = Date.now();
  return {
    node: "lab",
    mesh: true,
    failure_timeout: 15,
    nodes: [
      {
        id: "lab",
        self: true,
        up: 125,
        seen: 0,
        ffmpeg: true,
        draining: false,
        leader: true,
        platform: "darwin",
        mem_budget: 256_000_000,
        load: {
          cores: 8,
          cpu: 12.4,
          own: 3.1,
          net_in: -1,
          net_out: -1,
          disk_read: 1000,
          disk_write: 2000,
          mem_used: 150_000_000,
          pressure: false,
          upload: 2_500_000,
          received: 100_000_000,
          sent: 50_000_000,
          disk_total: 500_000_000_000,
          disk_free: 100_000_000_000,
          clients: 2,
          viewers: 1,
          cameras: { cam0: 1_200_000 },
          buffers: { cam0: { segments: 4, bytes: 150_000_000, pending: 25_000_000, pending_segments: 2 } },
          upload_queues: [
            {
              camera: "cam0",
              ready_files: 2,
              ready_bytes: 10_000_000,
              staged_files: 1,
              staged_bytes: 2_000_000,
              inflight_files: 1,
              inflight_bytes: 4_000_000,
              uploaded: 3,
              uploaded_bytes: 3_000_000_000,
              failures: 1,
            },
          ],
          upload_active: [
            {
              id: 1,
              camera: "cam0",
              key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m11.ts",
              size: 4_000_000,
              sent: 1_000_000,
              attempts: 2,
              started: new Date(now - 45_000).toISOString(),
            },
          ],
        },
        links: { phone: { rtt: 8.4, loss: 0.02, hops: 2 } },
      },
      {
        id: "phone",
        self: false,
        addr: "192.168.1.5:8971",
        up: 300,
        seen: 0.4,
        ffmpeg: false,
        draining: true,
        leader: false,
        platform: "android",
        battery: { level: 80, charging: false },
        mem_budget: 100_000_000,
        load: {
          cores: 4,
          cpu: 40,
          own: 20,
          net_in: 300_000,
          net_out: 120_000,
          disk_read: -1,
          disk_write: -1,
          mem_used: 20_000_000,
          pressure: true,
          upload: 0,
          received: 0,
          sent: 0,
          disk_total: 0,
          disk_free: 0,
          clients: 0,
          viewers: 0,
          cameras: { cam1: 400_000 },
          buffers: { cam1: { segments: 1, bytes: 5_000_000, pending: 0, pending_segments: 0 } },
          upload_queues: [],
          upload_active: [],
        },
        links: { lab: { rtt: 12.6, loss: 0.15, hops: 2 } },
      },
    ],
    cameras: [
      {
        name: "cam0",
        owner: "lab",
        active: "lab",
        rate: 1_200_000,
        motion: true,
        fps: 25,
        upload: true,
        on: true,
        memory_bytes: 150_000_000,
        pending_bytes: 25_000_000,
        pending_segments: 2,
        queue: { camera: "cam0", ready_files: 2, inflight_files: 1, staged_files: 1, failures: 1 },
      },
      {
        name: "cam1",
        owner: "phone",
        active: "phone",
        rate: 400_000,
        motion: false,
        fps: 25,
        upload: true,
        on: true,
        memory_bytes: 50_000_000,
        queue: { camera: "cam1" },
      },
      { name: "garage", owner: "lab", active: "", rate: 0, motion: false, on: true, error: "connect refused" },
      { name: "cam3", owner: "lab", active: "", rate: 0, motion: false, on: false },
    ],
    storage: {
      type: "s3",
      name: "S3 storage",
      detail: "aerie",
      total: 100_000_000_000,
      used: 40_000_000_000,
      recordings: 12,
      bytes: 3_200_000_000,
    },
    uploads: {
      cameras: [],
      in_progress: [
        {
          id: 1,
          camera: "cam0",
          key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m11.ts",
          size: 4_000_000,
          sent: 1_000_000,
          attempts: 2,
          started: new Date(now - 45_000).toISOString(),
        },
      ],
      log: [
        {
          time: new Date(now - 30_000).toISOString(),
          camera: "cam0",
          key: "cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m10.ts",
          size: 2_000_000,
          ok: true,
          duration: 0.5,
        },
        {
          time: new Date(now - 60_000).toISOString(),
          camera: "cam1",
          key: "cam1/2026/12/22/02/20261222T023100.000Z_phone_1_m9.ts",
          size: 1_500_000,
          ok: false,
          error: "HTTP 500",
          duration: 0.8,
        },
      ],
    },
  };
}

// aloneOverview is one node with no mesh, cameras, buffers or uploads.
function aloneOverview(): Overview {
  return {
    node: "solo",
    mesh: false,
    nodes: [
      {
        id: "solo",
        self: true,
        up: 30,
        seen: 0,
        ffmpeg: false,
        draining: false,
        leader: true,
        platform: "linux",
        mem_budget: 64_000_000,
        load: {
          cpu: -1,
          own: 25,
          net_in: -1,
          net_out: -1,
          disk_read: -1,
          disk_write: -1,
          mem_used: 0,
          pressure: false,
          upload: 0,
          received: 0,
          sent: 0,
          clients: 0,
          viewers: 0,
          cameras: {},
          buffers: {},
          upload_queues: [],
          upload_active: [],
        },
        links: null,
      },
    ],
    cameras: [],
    storage: { type: "discard", name: "Memory only", total: 0, used: 0, recordings: 0, bytes: 0 },
    uploads: { cameras: [], in_progress: [], log: [] },
  };
}

async function mockOverview(page: Page, overview: Overview) {
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: overview }));
}

test("the sidebar link opens the Mesh page", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await mockOverview(page, aloneOverview());
  await page.goto("/aerie/");
  await page.getByRole("link", { name: "Mesh", exact: true }).click();

  await expect(page).toHaveURL(/#\/mesh$/);
  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();
  // The route stays inside the app shell: no full page load, menu item selected.
  await expect(page.locator(".ant-menu-item-selected")).toContainText("Mesh");
});

test("a two-node mesh shows tiles, the interactive map and every table", async ({ page }) => {
  await mockOverview(page, meshOverview());
  await page.goto("/aerie/#/mesh");

  // Headings: one h1, h2 sections, h3 node ids in labelled regions.
  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  for (const title of ["Wire map", "Devices", "Links", "Cameras", "Queues by camera", "Uploads in progress", "Upload log"]) {
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  }
  const labRegion = page.getByRole("region", { name: "lab" });
  await expect(labRegion.getByRole("heading", { name: "lab", level: 3 })).toBeVisible();
  const phoneRegion = page.getByRole("region", { name: "phone" });
  await expect(phoneRegion.getByRole("heading", { name: "phone", level: 3 })).toBeVisible();

  // Tags: platform, self, leader on mesh, draining and the motion-detection note.
  await expect(labRegion.getByText("Mac", { exact: true })).toBeVisible();
  await expect(labRegion.getByText("leader", { exact: true })).toBeVisible();
  await expect(phoneRegion.getByText("no motion detection")).toBeVisible();
  await expect(page.getByText("no ffmpeg")).toHaveCount(0);

  // CPU chart header has no swatch; network has two.
  const labCharts = labRegion.locator(".mesh-chart");
  await expect(labCharts).toHaveCount(2);
  await expect(labCharts.nth(0).locator("i")).toHaveCount(0);
  await expect(labCharts.nth(1).locator(".mesh-key i")).toHaveCount(2);

  // Summary tiles.
  const summary = page.getByLabel("Summary");
  await expect(summary.getByText("2 of 3")).toBeVisible();
  await expect(summary.getByText("cameras recording")).toBeVisible();
  await expect(summary.getByText("1.6 MB/s")).toBeVisible();
  await expect(summary.getByText("2.5 MB/s")).toBeVisible();
  await expect(summary.getByText("to S3 storage")).toBeVisible();

  // Wire map: nodes are buttons; clicking one focuses its wires, clicking again clears.
  const map = page.getByRole("group", { name: "Cameras, the devices that record them, and the storage" });
  await expect(map).toBeVisible();
  const lab = page.getByRole("button", { name: /lab \(this one\), Mac, 1 stream · CPU 12%/ });
  const phone = page.getByRole("button", { name: /phone, Android, 1 stream · CPU 40%/ });
  await expect(lab).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("13 ms · 2 hops · weak")).toBeVisible();

  await lab.click();
  await expect(lab).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Focused on")).toBeVisible();
  await expect(phone).toHaveClass(/mesh-fade/);
  await lab.click();
  await expect(lab).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".mesh-fade")).toHaveCount(0);

  // Hovering a camera shows its tooltip.
  await page.getByRole("img", { name: "cam0, Recorded by lab, Motion now" }).hover();
  await expect(page.getByRole("tooltip")).toContainText("Recorded by lab");

  // The tooltip stays clamped inside the map canvas, even for the tall phone node.
  await phone.hover();
  await expect(page.getByRole("tooltip")).toContainText("⚠ Memory pressure");
  const tipInside = await page.evaluate(() => {
    const t = document.querySelector(".mesh-tip")!.getBoundingClientRect();
    const c = document.querySelector(".mesh-map-canvas")!.getBoundingClientRect();
    return { left: t.left - c.left, top: t.top - c.top, right: c.right - t.right, bottom: c.bottom - t.bottom };
  });
  expect(tipInside.left).toBeGreaterThanOrEqual(4);
  expect(tipInside.top).toBeGreaterThanOrEqual(4);
  expect(tipInside.right).toBeGreaterThanOrEqual(0);
  expect(tipInside.bottom).toBeGreaterThanOrEqual(0);

  // Node cards and their charts. Scope to the page: the shell's status bar
  // also shows "CPU 12%" on every page.
  await expect(page.locator(".mesh-page").getByText("CPU 12%", { exact: true })).toBeVisible();
  await expect(page.getByText("⚠ Short of memory")).toBeVisible();
  await expect(page.getByRole("img", { name: "Network" })).toHaveCount(2);

  // Tables.
  for (const title of ["Links", "Cameras", "Queues by camera", "Uploads in progress", "Upload log"]) {
    await expect(page.locator(".ant-card-head-title", { hasText: new RegExp(`^${title}$`) })).toBeVisible();
  }
  await expect(page.getByText("⚠ 15%")).toBeVisible();
  await expect(page.getByText("✓ Recording").first()).toBeVisible();
  await expect(page.getByText("✕ connect refused")).toBeVisible();
  await expect(page.getByText("25 MB (2 recordings)")).toBeVisible();
  await expect(page.getByText("1 MB of 4 MB")).toBeVisible();
  await expect(page.getByText("✓ Sent")).toBeVisible();
  await expect(page.getByText("✕ HTTP 500")).toBeVisible();
  // A mesh does not show the works-alone note.
  await expect(page.getByText("This device works alone.")).toHaveCount(0);
});

test("a single node works alone and hides empty sections", async ({ page }) => {
  await mockOverview(page, aloneOverview());
  await page.goto("/aerie/#/mesh");

  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Devices", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cameras", level: 2 })).toBeVisible();
  await expect(page.getByText("Nothing is kept")).toBeVisible();
  await expect(page.getByText("Download (Aerie)")).toBeVisible();
  await expect(page.getByText("Down 0 KB/s")).toBeVisible();

  const solo = page.getByRole("region", { name: "solo" });
  await expect(solo.getByRole("heading", { name: "solo", level: 3 })).toBeVisible();
  await expect(solo.getByText("Linux", { exact: true })).toBeVisible();
  await expect(solo.getByText("this device")).toBeVisible();
  await expect(solo.getByText("no motion detection")).toBeVisible();
  await expect(solo.getByText("no ffmpeg")).toHaveCount(0);
  // A mesh-off node never shows the leader tag.
  await expect(solo.getByText("leader", { exact: true })).toHaveCount(0);
  await expect(solo.getByText("unknown", { exact: true })).toHaveCount(0);

  const cameras = page.locator(".ant-card", { has: page.locator(".ant-card-head-title", { hasText: /^Cameras$/ }) });
  await expect(cameras.locator(".ant-empty-description")).toHaveText("No data");
  for (const title of ["Links", "Queues by camera", "Uploads in progress", "Upload log"]) {
    await expect(page.locator(".ant-card-head-title", { hasText: new RegExp(`^${title}$`) })).toHaveCount(0);
  }

  const alone = page.locator(".mesh-alone");
  await expect(alone).toContainText("This device works alone.");
  await expect(alone).toContainText("mesh: {enabled: true, secret: …}");
});

test("shows an accessible Loading… status until the overview arrives", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/aerie/overview", async (route) => {
    await gate;
    await route.fulfill({ json: aloneOverview() });
  });
  await page.goto("/aerie/#/mesh");

  const meshPage = page.locator(".mesh-page");
  await expect(meshPage.getByRole("status")).toHaveText("Loading…");
  await expect(meshPage).toHaveAttribute("aria-busy", "true");

  release();
  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();
  await expect(meshPage.getByRole("status")).toHaveCount(0);
  await expect(page.locator(".mesh-page")).toHaveAttribute("aria-busy", "false");
});

test("dark theme keeps CPU/storage bars blue and memory bars teal", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("aerie-ui-theme", "dark"));
  await mockOverview(page, meshOverview());
  await page.goto("/aerie/#/mesh");
  await expect(page.getByRole("group", { name: "Cameras, the devices that record them, and the storage" })).toBeVisible();

  const colors = await page.evaluate(() => {
    const swatch = (label: string) => {
      const span = [...document.querySelectorAll(".mesh-legend span")].find((s) => s.textContent?.trim() === label);
      return span ? getComputedStyle(span.querySelector("i")!).backgroundColor : "";
    };
    const fill = (selector: string) => getComputedStyle(document.querySelector(selector)!).fill;
    return {
      theme: document.documentElement.dataset.theme,
      cpuSwatch: swatch("CPU bar"),
      memSwatch: swatch("Memory bar"),
      cpuBar: fill(".mesh-cpu-bar"),
      storageBar: fill(".mesh-storage-bar"),
      memBar: fill(".mesh-mem-bar"),
    };
  });
  expect(colors.theme).toBe("dark");
  expect(colors.cpuSwatch).toBe("rgb(51, 140, 237)");
  expect(colors.cpuBar).toBe("rgb(51, 140, 237)");
  expect(colors.storageBar).toBe("rgb(51, 140, 237)");
  expect(colors.memSwatch).toBe("rgb(45, 212, 191)");
  expect(colors.memBar).toBe("rgb(45, 212, 191)");
  expect(colors.cpuSwatch).not.toBe(colors.memSwatch);
});

// WCAG AA contrast for state tags and secondary text, checked against the
// actual computed colours in both themes.
for (const theme of ["light", "dark"] as const) {
  test(`state tags and secondary text meet WCAG AA contrast in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((mode) => localStorage.setItem("aerie-ui-theme", mode), theme);
    await mockOverview(page, meshOverview());
    await page.goto("/aerie/#/mesh");
    await expect(page.getByText("✓ Recording").first()).toBeVisible();
    await expect(page.getByText("leader", { exact: true })).toBeVisible();

    const results = await page.evaluate(() => {
      type RGB = { r: number; g: number; b: number; a: number };
      const parse = (value: string): RGB | null => {
        const m = value.match(/rgba?\(([^)]+)\)/);
        if (!m) return null;
        const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
        if (parts.length < 3) return null;
        return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
      };
      const lum = (c: RGB) => {
        const f = (v: number) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
      };
      const contrast = (a: RGB, b: RGB) => {
        const l1 = lum(a);
        const l2 = lum(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const blend = (fg: RGB, bg: RGB): RGB => ({
        r: fg.r * fg.a + bg.r * (1 - fg.a),
        g: fg.g * fg.a + bg.g * (1 - fg.a),
        b: fg.b * fg.a + bg.b * (1 - fg.a),
        a: 1,
      });
      const backgroundOf = (el: Element): RGB => {
        const layers: RGB[] = [];
        for (let n: Element | null = el; n; n = n.parentElement) {
          const c = parse(getComputedStyle(n).backgroundColor);
          if (c && c.a > 0) {
            layers.push(c);
            if (c.a >= 1) break;
          }
        }
        let bg: RGB = { r: 255, g: 255, b: 255, a: 1 };
        for (const layer of layers.reverse()) bg = blend(layer, bg);
        return bg;
      };
      const check = (label: string, el: Element | null) => {
        if (!el) return { label, error: "missing" };
        const style = getComputedStyle(el);
        let fg = parse(style.color);
        if (!fg) return { label, error: "no color" };
        const bg = backgroundOf(el);
        if (fg.a < 1) fg = blend(fg, bg);
        return {
          label,
          ratio: Math.round(contrast(fg, bg) * 100) / 100,
          color: style.color,
          background: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
          text: (el.textContent || "").trim().slice(0, 32),
        };
      };
      const leafByText = (text: string) =>
        [...document.querySelectorAll(".mesh-page *")].find(
          (el) => el.children.length === 0 && el.textContent?.trim() === text,
        ) ?? null;
      const secondary = (needle: string) =>
        [...document.querySelectorAll(".mesh-page .ant-typography-secondary")].find((el) =>
          el.textContent?.includes(needle),
        ) ?? null;
      const targets: Array<[string, Element | null]> = [
        ["leader", leafByText("leader")],
        ["handing over its cameras", leafByText("handing over its cameras")],
        ["no motion detection", leafByText("no motion detection")],
        ["this device", leafByText("this device")],
        ["Now", leafByText("Now")],
        ["✓ Recording", leafByText("✓ Recording")],
        ["✕ connect refused", leafByText("✕ connect refused")],
        ["⚠ 15%", leafByText("⚠ 15%")],
        ["✓ Sent", leafByText("✓ Sent")],
        ["✕ HTTP 500", leafByText("✕ HTTP 500")],
        ["✓ None", leafByText("✓ None")],
        ["⚠ Short of memory", leafByText("⚠ Short of memory")],
        ["subtitle", secondary("Cameras, devices, storage and uploads")],
        ["hint", secondary("Click a device to focus")],
        ["device count", secondary("2 devices")],
        ["links count", secondary("2 links")],
      ];
      return targets.map(([label, el]) => check(label, el));
    });
    for (const row of results) {
      expect(row.error, `${theme} ${row.label}: ${JSON.stringify(row)}`).toBeUndefined();
      expect(
        row.ratio,
        `${theme} ${row.label} ${row.color} on ${row.background} "${row.text}"`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("the Mesh route sets Mesh - Aerie as the document title and restores it when leaving", async ({ page }) => {
  await mockOverview(page, aloneOverview());
  await page.goto("/aerie/#/mesh");
  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Mesh - Aerie");

  // Navigating inside the app swaps to the next page's title, and returning sets Mesh again.
  await page.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/#\/events$/);
  await expect(page).toHaveTitle("Events - Aerie");
  await page.getByRole("link", { name: "Mesh", exact: true }).click();
  await expect(page).toHaveURL(/#\/mesh$/);
  await expect(page).toHaveTitle("Mesh - Aerie");
});

test("the overview poll is serial on a slow node: one request per poller stays in flight", async ({ page }) => {
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const gates: Array<() => void> = [];
  await page.route("**/api/aerie/overview", async (route) => {
    calls += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise<void>((resolve) => gates.push(resolve));
    inFlight -= 1;
    await route.fulfill({ json: meshOverview() });
  });
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok" } }));
  await page.goto("/aerie/#/mesh");
  await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();

  // Let several 2-second intervals pass while the first answers are still held.
  await page.waitForTimeout(5500);
  // Mesh and the shell status bar each keep at most one overview request in
  // flight; without serial polling Mesh alone would have stacked three by now.
  expect(calls).toBeLessThanOrEqual(2);
  expect(maxInFlight).toBeLessThanOrEqual(2);
  expect(calls).toBeGreaterThanOrEqual(1);

  gates.splice(0).forEach((release) => release());
  await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();
});

test("a focused wire keeps focus and its live tooltip when its kind changes on a poll", async ({ page }) => {
  let flipped = false;
  await page.route("**/api/aerie/overview", (route) => {
    const overview = meshOverview();
    if (flipped) {
      overview.nodes[0].load!.upload = 0; // lab → storage: out becomes idle
      overview.cameras[0].active = ""; // cam0 → lab: in becomes idle
      overview.cameras[0].rate = 0;
      overview.nodes[0].links = { phone: { rtt: 8.4, loss: 0.02, hops: 1 } };
      overview.nodes[1].links = { lab: { rtt: 9.6, loss: 0.05, hops: 1 } }; // weak becomes peer
    }
    return route.fulfill({ json: overview });
  });
  await page.goto("/aerie/#/mesh");
  const storageWire = page.getByRole("img", { name: "lab → S3 storage, 2.5 MB/s" });
  await expect(storageWire).toBeVisible();
  await storageWire.focus();
  await expect(storageWire).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("2.5 MB/s");

  flipped = true;
  const updated = page.getByRole("img", { name: "lab → S3 storage, 0 KB/s" });
  await expect(updated).toBeVisible({ timeout: 6000 });
  await expect(updated).toBeFocused();
  await expect(updated.locator(".mesh-wire")).toHaveClass(/idle/);
  await expect(page.getByRole("tooltip")).toContainText("0 KB/s");
  await expect(page.getByRole("tooltip")).not.toContainText("2.5 MB/s");

  // Camera and peer wires keep their identity too.
  const camWire = page.getByRole("img", { name: "cam0 → lab, not connected" });
  await camWire.focus();
  await expect(camWire).toBeFocused();
  const peerWire = page.getByRole("img", { name: /lab ↔ phone, Latency 9\.6 ms, 1 hop, 5% of heartbeats lost/ });
  await expect(peerWire.locator(".mesh-wire")).toHaveClass(/peer/);
});

test("Refresh shows the button spinner and aria-busy until the manual refresh settles", async ({ page }) => {
  let gate: Promise<void> | null = null;
  let release!: () => void;
  let failNext = false;
  await page.route("**/api/aerie/overview", async (route) => {
    if (gate) await gate;
    if (failNext) {
      await route.fulfill({ status: 500, json: { message: "overview unavailable" } });
      return;
    }
    await route.fulfill({ json: meshOverview() });
  });
  await page.goto("/aerie/#/mesh");
  await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();
  const meshPage = page.locator(".mesh-page");
  const refresh = page.getByRole("button", { name: "Refresh now" });
  await expect(meshPage).toHaveAttribute("aria-busy", "false");
  await expect(refresh.locator(".ant-btn-loading-icon")).toHaveCount(0);

  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await refresh.click();
  await expect(meshPage).toHaveAttribute("aria-busy", "true");
  await expect(refresh).toHaveClass(/ant-btn-loading/);
  await expect(refresh.locator(".ant-btn-loading-icon")).toBeVisible();

  release();
  await expect(meshPage).toHaveAttribute("aria-busy", "false", { timeout: 5000 });
  await expect(refresh).not.toHaveClass(/ant-btn-loading/);
  await expect(refresh.locator(".ant-btn-loading-icon")).toHaveCount(0);

  // The spinner also clears when the manual refresh fails.
  failNext = true;
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await refresh.click();
  await expect(meshPage).toHaveAttribute("aria-busy", "true");
  await expect(refresh.locator(".ant-btn-loading-icon")).toBeVisible();
  release();
  await expect(meshPage).toHaveAttribute("aria-busy", "false", { timeout: 5000 });
  await expect(refresh.locator(".ant-btn-loading-icon")).toHaveCount(0);
  await expect(page.getByText(/Showing the last answer received\./)).toBeVisible();
});

test("the old /aerie/mesh address redirects into the app and its status bar opens Settings tabs", async ({ page, request }) => {
  await mockOverview(page, meshOverview());
  const r = await request.get("/aerie/mesh", { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers()["location"]).toBe("/aerie/#/mesh");

  await page.goto("/aerie/mesh");
  await expect(page).toHaveURL(/\/aerie\/#\/mesh$/);
  const links = page.locator("#aerie-bar a");
  await expect(links.nth(0)).toHaveAttribute("href", "#/settings?tab=storage");
  await expect(links.nth(1)).toHaveAttribute("href", "#/settings?tab=memory");

  await links.nth(0).click();
  await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=storage$/);
  await expect(page.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("id", "settings-panel-storage");

  await page.goto("/aerie/mesh");
  await page.locator("#aerie-bar a").nth(1).click();
  await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=memory$/);
  await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("id", "settings-panel-memory");

  // The old settings address keeps its query too.
  await page.goto("/aerie/settings?tab=memory");
  await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=memory$/);
  await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
});

test("on a page outside /aerie/ the status bar still links to /settings#storage and /settings#memory", async ({ page }) => {
  await mockOverview(page, meshOverview());
  await page.route("**/static-ui-page", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><body><div id="pageRoot"></div><script src="/aerie/menu.js" defer></script></body></html>',
    }),
  );
  await page.goto("/static-ui-page");
  const links = page.locator("#aerie-bar a");
  await expect(links.nth(0)).toHaveAttribute("href", "/settings#storage");
  await expect(links.nth(1)).toHaveAttribute("href", "/settings#memory");
});

test("shows an error when the overview cannot be read and Try again asks again", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/aerie/overview", (route) => {
    calls += 1;
    return route.fulfill({ status: 500, json: { message: "overview unavailable" } });
  });
  await page.goto("/aerie/#/mesh");

  await expect(page.getByText("Aerie does not answer. Trying again…")).toBeVisible();
  await expect(page.getByText("overview unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => calls).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("prefers reduced motion hides the moving flow dashes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockOverview(page, meshOverview());
  await page.goto("/aerie/#/mesh");

  const flow = page.locator(".mesh-flow").first();
  await expect(flow).toBeAttached();
  await expect(flow).toHaveCSS("display", "none");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the drawer opens the Mesh page and the map fits the screen", async ({ page }) => {
    await emptyCamerasAsArrays(page);
    await mockOverview(page, meshOverview());
    await page.goto("/aerie/");

    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", { name: "Mesh", exact: true }).click();

    await expect(page).toHaveURL(/#\/mesh$/);
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();

    const map = page.getByRole("group", { name: "Cameras, the devices that record them, and the storage" });
    await expect(map).toBeVisible();
    const box = await map.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(390);
    expect(box!.height).toBeGreaterThan(100);

    // The page itself does not scroll sideways; wide tables scroll in their cards.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Tapping a node focuses it on a small screen too.
    const lab = page.getByRole("button", { name: /lab \(this one\)/ });
    await lab.scrollIntoViewIfNeeded();
    await lab.click();
    await expect(page.getByText("Focused on")).toBeVisible();
  });
});

test.describe("on a touch phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("sparkline charts allow vertical page scrolling", async ({ page }) => {
    await mockOverview(page, meshOverview());
    await page.goto("/aerie/#/mesh");
    await expect(page.getByRole("heading", { name: "Wire map", level: 2 })).toBeVisible();

    const touchActions = await page.evaluate(() =>
      [...document.querySelectorAll<SVGElement>(".mesh-chart svg")].map((svg) => getComputedStyle(svg).touchAction),
    );
    expect(touchActions.length).toBeGreaterThanOrEqual(2);
    expect(touchActions.every((value) => value === "pan-y")).toBe(true);

    const content = page.locator(".app-content");
    const chart = page.locator(".mesh-chart svg").first();
    // Put the first chart in the middle of the scrolling pane.
    await content.evaluate((el) => {
      const map = el.querySelector(".mesh-chart svg")!.getBoundingClientRect();
      el.scrollTop += map.top - el.getBoundingClientRect().top - 140;
    });
    const before = await content.evaluate((el) => el.scrollTop);
    const box = await chart.boundingBox();
    expect(box).not.toBeNull();
    const x = box!.x + box!.width / 2;
    const y = box!.y + box!.height / 2;

    // A vertical swipe that starts on the chart scrolls the page instead of
    // being swallowed by the chart.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 0 }] });
    for (let dy = 20; dy <= 160; dy += 20) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - dy, id: 0 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 30);
  });
});
