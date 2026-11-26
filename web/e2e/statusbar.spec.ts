// The bottom status bar: live items, titles, links, failure fallback, health
// indicator and compact mobile labels.
import { expect, test, type Page } from "@playwright/test";

const overview = {
  node: "homeserver",
  mesh: true,
  settling: false,
  failure_timeout: 6,
  nodes: [
    {
      id: "homeserver",
      self: true,
      up: 2000,
      seen: 0,
      weight: 32,
      mem_budget: 5e9,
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
        cameras: { a: 600_000 },
      },
    },
  ],
  cameras: [],
  storage: { type: "gdrive", name: "Google Drive", total: 5.5e12, used: 110e9, recordings: 748, bytes: 1, queued: 1, failures: 0 },
  uploads: {},
  pool_version: 6,
  discovery: { auto: false, found: 0, added: 0 },
};

const expected = [
  ["Google Drive 110 GB of 5.5 TB ↑ 0 KB/s", "Recordings go to Google Drive. 748 recordings, 1 waiting to be sent", "#/settings?tab=storage"],
  ["Mem 747 MB/5 GB", "Video held in memory: 747 MB of 5 GB", "#/settings?tab=memory"],
  ["Disk 6 GB free", "System disk: 6 GB free of 200 GB", "#/mesh"],
  ["Total ↓418 MB ↑326 MB", "Since Aerie started: 418 MB received from cameras, 326 MB sent to storage", "#/mesh"],
  ["CPU 18%", "The whole machine uses 18% of its processor, Aerie 16.2%", "#/mesh"],
  ["Net ↓ 0.6 ↑ 10.3 MB/s", "Network traffic of the whole machine", "#/mesh"],
  ["Disk read 0 write 31 KB/s", "Disk traffic of the whole machine: read and written", "#/mesh"],
  ["1 node", "Devices in the mesh", "#/mesh"],
];

async function mockShell(page: Page, overviewAnswer: () => Promise<{ status: number; json: unknown }> | { status: number; json: unknown } = () => ({ status: 200, json: overview })) {
  await page.route("**/api/aerie/overview", async (route) => {
    const answer = await overviewAnswer();
    await route.fulfill({ status: answer.status, json: answer.json });
  });
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "homeserver" } }));
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/labels", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/config", (route) => route.fulfill({ json: {} }));
  await page.route(/\/api\/events(\?.*)?$/, (route) => route.fulfill({ json: [] }));
}

test("the status bar is visible with the exact live items on every route", async ({ page }) => {
  await mockShell(page);
  for (const hash of ["", "#/events", "#/playback", "#/review", "#/system", "#/mesh", "#/settings"]) {
    await page.goto(`/aerie/${hash}`);
    const bar = page.getByRole("status", { name: "System status" });
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute("aria-label", "System status");
    await expect(bar).toHaveAttribute("aria-live", "off");
    await expect(bar.locator("a")).toHaveCount(8);
    await expect(bar.locator("a").first()).toContainText("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s");
    const box = await page.locator(".statusbar").boundingBox();
    expect(box?.height).toBe(32);
    expect(Math.round(box!.y + box!.height)).toBe(page.viewportSize()!.height);
  }
});

test("status bar items have exact text, titles, aria labels, links and red disk state", async ({ page }) => {
  await mockShell(page);
  await page.goto("/aerie/");
  const bar = page.getByRole("status", { name: "System status" });
  await expect(bar.locator("a")).toHaveCount(8);
  for (let i = 0; i < expected.length; i++) {
    const [text, title, href] = expected[i];
    const link = bar.locator("a").nth(i);
    await expect(link.locator("span")).toHaveText(text);
    await expect(link).toHaveAttribute("title", title);
    await expect(link).toHaveAttribute("aria-label", title);
    await expect(link).toHaveAttribute("href", href);
    await expect(link.locator("svg")).toHaveAttribute("aria-hidden", "true");
  }
  // Disk 6 GB of 200 GB is under 5%: red #b91c1c, everything else normal.
  await expect(bar.locator("a").nth(2)).toHaveCSS("color", "rgb(185, 28, 28)");
  await expect(bar.locator("a").nth(0)).not.toHaveCSS("color", "rgb(185, 28, 28)");
  // Healthy indicator on the right.
  const healthy = page.locator(".statusbar-health");
  await expect(healthy).toContainText("System is healthy");
  await expect(healthy).toHaveClass(/ok/);
});

test("clicking status bar items opens the SPA Settings tabs and Mesh", async ({ page }) => {
  await mockShell(page);
  await page.route("**/api/aerie/settings", (route) => route.fulfill({ status: 503, json: { message: "settings unavailable" } }));
  await page.goto("/aerie/");
  const bar = page.getByRole("status", { name: "System status" });

  await bar.locator("a").nth(0).click();
  await expect(page).toHaveURL(/#\/settings\?tab=storage$/);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  // The sidebar shell stays in place: no full page load.
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

  await bar.locator("a").nth(1).click();
  await expect(page).toHaveURL(/#\/settings\?tab=memory$/);

  await bar.locator("a").nth(2).click();
  await expect(page).toHaveURL(/#\/mesh$/);
  await expect(page.getByRole("heading", { name: "Mesh" })).toBeVisible();
});

test("a failing overview shows the red fallback and recovers on the next 2 s poll", async ({ page }) => {
  let fail = true;
  await mockShell(page, () => (fail ? { status: 500, json: { message: "down" } } : { status: 200, json: overview }));
  await page.goto("/aerie/");
  const bar = page.getByRole("status", { name: "System status" });
  const first = bar.locator("a").first();
  await expect(first).toContainText("Aerie does not answer");
  await expect(first).toHaveAttribute("title", "Trying again");
  await expect(first).toHaveAttribute("aria-label", "Trying again");
  await expect(first).toHaveCSS("color", "rgb(185, 28, 28)");
  await expect(page.locator(".statusbar-health")).toHaveClass(/warn/);

  fail = false;
  await expect(first).toContainText("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s", { timeout: 6000 });
  await expect(bar.locator("a")).toHaveCount(8);
  await expect(page.locator(".statusbar-health")).toContainText("System is healthy");
});

test("the overview is polled every 2 s", async ({ page }) => {
  let count = 0;
  await page.route("**/api/aerie/overview", (route) => {
    count++;
    return route.fulfill({ json: overview });
  });
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "homeserver" } }));
  await page.goto("/aerie/");
  await expect.poll(() => count, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the bar stays a single scrollable line with compact labels and no page overflow", async ({ page }) => {
    await mockShell(page);
    await page.goto("/aerie/");
    const bar = page.getByRole("status", { name: "System status" });
    await expect(bar).toBeVisible();
    await expect(bar.locator("a")).toHaveCount(8);
    const texts = await bar.locator("a span").allTextContents();
    expect(texts).toEqual([
      "Google Drive 2%",
      "747 MB/5 GB",
      "6 GB free",
      "Σ↓418 MB ↑326 MB",
      "18%",
      "↓0.6 ↑10.3 MB/s",
      "R0 W31 KB/s",
      "1",
    ]);
    const metrics = await page.evaluate(() => {
      const el = document.getElementById("aerie-bar")!;
      const style = getComputedStyle(el);
      const status = document.querySelector(".statusbar")!.getBoundingClientRect();
      return {
        flexWrap: style.flexWrap,
        fontSize: style.fontSize,
        gap: style.columnGap,
        overflowX: style.overflowX,
        height: status.height,
        bottom: Math.round(status.bottom),
        docWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        barScrollWidth: el.scrollWidth,
        barClientWidth: el.clientWidth,
      };
    });
    expect(metrics.flexWrap).toBe("nowrap");
    expect(metrics.fontSize).toBe("11px");
    expect(metrics.gap).toBe("9px");
    expect(metrics.overflowX).toBe("auto");
    expect(metrics.height).toBe(32);
    expect(metrics.bottom).toBe(844);
    expect(metrics.docWidth).toBeLessThanOrEqual(390);
    // Overflow stays inside the bar: it scrolls sideways instead of widening the page.
    expect(metrics.barScrollWidth).toBeGreaterThanOrEqual(metrics.barClientWidth);
    await expect(page.locator(".statusbar-health")).toContainText("Healthy");
  });
});
