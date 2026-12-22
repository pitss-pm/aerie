// A phone-sized viewport: the header shrinks to a hamburger that opens the nav
// drawer, the brand stays readable and the status bar uses compact labels.
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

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
      },
    },
  ],
  cameras: [],
  storage: { type: "gdrive", name: "Google Drive", total: 5.5e12, used: 110e9, recordings: 748, bytes: 1, queued: 1, failures: 0 },
  uploads: {},
  pool_version: 6,
  discovery: { auto: false, found: 0, added: 0 },
};

async function mockShell(page: Page) {
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: overview }));
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", node: "homeserver" } }));
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [] }));
}

test("the hamburger opens the nav drawer with brand, all ten links and closes on navigation", async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await mockShell(page);
  await page.goto("/aerie/");

  const hamburger = page.getByRole("button", { name: "Menu" });
  await expect(hamburger).toBeVisible();
  await expect(hamburger).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".app-rail")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Aerie", exact: true })).toBeVisible();
  await hamburger.click();
  await expect(hamburger).toHaveAttribute("aria-expanded", "true");

  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".brand-drawer")).toContainText("Aerie");
  const links = drawer.getByRole("navigation", { name: "Main navigation" }).getByRole("link");
  await expect(links).toHaveCount(10);
  for (const name of ["Live", "Events", "Playback", "Review", "Detection", "Faces", "Workflows", "System", "Mesh", "Settings"]) {
    await expect(drawer.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(drawer.getByRole("link", { name: "Live", exact: true })).toHaveAttribute("aria-current", "page");
  // The drawer close button is accessible.
  await expect(drawer.getByRole("button", { name: /Close/i })).toBeVisible();

  // Picking a page navigates there and closes the drawer.
  await drawer.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/#\/events$/);
  await expect(drawer).toBeHidden();
  await expect(hamburger).toHaveAttribute("aria-expanded", "false");

  // The drawer closes with its close button too.
  await hamburger.click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /Close/i }).click();
  await expect(drawer).toBeHidden();
});

test("the phone header keeps the theme menu and sign-out controls, and compact status bar labels", async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await mockShell(page);
  await page.goto("/aerie/");
  await expect(page.getByRole("button", { name: /Theme: system\. Change theme/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign out" })).toBeVisible();
  const bar = page.getByRole("status");
  await expect(bar).toBeVisible();
  await expect(bar.locator("a").first()).toHaveText("Google Drive 2%");
  await expect(page.locator(".statusbar-health")).toContainText("Healthy");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
