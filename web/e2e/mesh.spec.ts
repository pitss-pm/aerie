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
