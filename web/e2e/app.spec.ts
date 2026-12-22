// The app shell: the UI served at /aerie/, its navigation, theme control,
// not-found page, accessibility, responsive frame and light-theme contrast.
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

async function mockOverview(page: Page, body: unknown = overview) {
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: body }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "homeserver" } }));
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [] }));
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

test("the UI loads at /aerie/ with the Aerie title, brand and status bar", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/aerie/");
  await expect(page).toHaveTitle("Live - Aerie");
  await expect(page.getByRole("link", { name: "Aerie", exact: true })).toBeVisible();
  await expect(page.locator(".rail-brand img")).toBeVisible();
  const bar = page.getByRole("status", { name: "System status" });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s");
});

test("the nav lists all ten pages in order and marks the current one", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/aerie/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const links = nav.getByRole("link");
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
  for (const name of ["Live", "Events", "Playback", "Review", "Detection", "Faces", "Workflows", "System", "Mesh", "Settings"]) {
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(nav.getByRole("link", { name: "Live", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Events", exact: true })).not.toHaveAttribute("aria-current", "page");

  await nav.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/#\/events$/);
  await expect(nav.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Live", exact: true })).not.toHaveAttribute("aria-current", "page");
  await expect(page.locator(".ant-menu-item-selected")).toContainText("Events");

  await nav.getByRole("link", { name: "Faces", exact: true }).click();
  await expect(page).toHaveURL(/#\/faces$/);
  await expect(page.getByRole("heading", { level: 1, name: "Face library" })).toBeVisible();
  await expect(page).toHaveTitle("Faces - Aerie");
  await expect(nav.getByRole("link", { name: "Faces", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".ant-menu-item-selected")).toContainText("Faces");

  await nav.getByRole("link", { name: "Mesh", exact: true }).click();
  await expect(page).toHaveURL(/#\/mesh$/);
  await expect(page.locator(".ant-menu-item-selected")).toContainText("Mesh");
});

test("the theme menu offers Light, Dark and System and remembers the choice", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/aerie/");
  const button = page.getByRole("button", { name: /Change theme/ });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-haspopup", "menu");
  await expect(button).toHaveAttribute("aria-label", "Theme: system. Change theme");
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);

  await button.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Light" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Dark" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "System" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Dark" }).click();

  await expect.poll(() => page.evaluate(() => localStorage.getItem("aerie-ui-theme"))).toBe("dark");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await expect(page.getByRole("button", { name: "Theme: dark. Change theme" })).toBeVisible();

  // The explicit choice survives a reload.
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await expect(page.getByRole("button", { name: "Theme: dark. Change theme" })).toBeVisible();

  await page.getByRole("button", { name: "Theme: dark. Change theme" }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Light" }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("aerie-ui-theme"))).toBe("light");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
});

test("the skip link moves focus to the main pane without changing the route", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/aerie/#/events");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  await expect(page).toHaveURL(/#\/events$/);
});

test("an unknown route shows the styled not-found page inside the shell", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/aerie/#/does-not-exist");
  await expect(page.getByRole("heading", { name: "Nothing here." })).toBeVisible();
  await expect(page.getByText("This page does not exist.")).toBeVisible();
  await expect(page).toHaveTitle("Page not found - Aerie");
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expect(page.getByRole("status", { name: "System status" })).toBeVisible();

  await page.getByRole("link", { name: "Go to Live" }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
  await expect(page).toHaveTitle("Live - Aerie");
});

test("light theme brand wordmark has readable contrast in the header and drawer", async ({ page }) => {
  await mockOverview(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/aerie/");
  await expect(page.locator(".header .brand span")).toBeVisible();
  const header = await contrastOf(page, ".header .brand span");
  expect(header.ratio, JSON.stringify(header)).toBeGreaterThanOrEqual(4.5);
  expect(header.color).not.toContain("rgba(0, 0, 0, 0)");

  await page.getByRole("button", { name: "Menu" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.locator(".brand-drawer span")).toBeVisible();
  const drawerContrast = await contrastOf(page, ".brand-drawer span");
  expect(drawerContrast.ratio, JSON.stringify(drawerContrast)).toBeGreaterThanOrEqual(4.5);

  // Dark theme is readable too.
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    localStorage.setItem("aerie-ui-theme", "dark");
  });
  await page.reload();
  const darkHeader = await contrastOf(page, ".header .brand span");
  expect(darkHeader.ratio, JSON.stringify(darkHeader)).toBeGreaterThanOrEqual(4.5);
});

test.describe("responsive frame", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("1024px keeps the 52px rail and opaque 48px header without horizontal scroll", async ({ page }) => {
    await mockOverview(page);
    await page.goto("/aerie/");
    await expect(page.locator(".app-rail")).toBeVisible();
    const rail = await page.locator(".app-rail").boundingBox();
    expect(rail?.width).toBe(52);
    expect(rail?.height).toBe(768);
    await expect(page.getByRole("button", { name: "Menu" })).toHaveCount(0);
    const header = await page.locator(".header").boundingBox();
    expect(header?.height).toBe(48);
    const bg = await page.locator(".header").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe("rgba(0, 0, 0, 0)");
    const status = await page.locator(".statusbar").boundingBox();
    expect(status?.height).toBe(32);
    expect(status?.y).toBe(736);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
  });

  test("the frame keeps rail, header and status bar visible while a long page scrolls, and resets scroll on navigation", async ({ page }) => {
    await mockOverview(page);
    await page.goto("/aerie/#/events");
    await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.style.height = "2400px";
      spacer.dataset.testid = "scroll-spacer";
      document.querySelector(".page")?.appendChild(spacer);
      const main = document.getElementById("main")!;
      main.scrollTop = 1200;
    });
    await expect.poll(() => page.evaluate(() => document.getElementById("main")!.scrollTop)).toBe(1200);
    await expect(page.locator(".app-rail")).toBeVisible();
    const railLink = await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Live" }).boundingBox();
    expect(railLink?.y).toBeGreaterThanOrEqual(0);
    expect(railLink!.y).toBeLessThan(100);
    const header = await page.locator(".header").boundingBox();
    expect(header?.y).toBe(0);
    const status = await page.locator(".statusbar").boundingBox();
    expect(status?.y).toBe(736);

    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Playback", exact: true }).click();
    await expect(page).toHaveURL(/#\/playback$/);
    await expect.poll(() => page.evaluate(() => document.getElementById("main")!.scrollTop)).toBe(0);
  });
});

test.describe("tablet 768px", () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test("768px uses the hamburger and drawer without horizontal scroll", async ({ page }) => {
    await mockOverview(page);
    await page.goto("/aerie/");
    await expect(page.locator(".app-rail")).toHaveCount(0);
    const hamburger = page.getByRole("button", { name: "Menu" });
    await expect(hamburger).toBeVisible();
    await expect(hamburger).toHaveAttribute("aria-expanded", "false");
    await hamburger.click();
    await expect(hamburger).toHaveAttribute("aria-expanded", "true");
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.locator(".statusbar")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
  });
});
