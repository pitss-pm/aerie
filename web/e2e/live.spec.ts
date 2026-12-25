// Live: the empty pool, the populated camera wall and its controls.
import { expect, test, type Page } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

// A tiny valid PNG served as the camera still and snapshot.
const snapshotBody = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const cameras = [
  {
    name: "front",
    running_here: true,
    runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 },
    buffer: { segments: 3, memory_bytes: 4194304, pending_bytes: 524288, pending_count: 2 },
  },
  { name: "garage", owner: "nvr-b", running_here: false },
  { name: "garden", running_here: false },
];

const overview = {
  cameras: [
    {
      name: "front",
      owner: "lab",
      active: "lab",
      rate: 250000,
      motion: true,
      fps: 24,
      upload: true,
      on: true,
      memory_bytes: 4194304,
      pending_bytes: 524288,
      pending_segments: 2,
    },
    {
      name: "garage",
      owner: "nvr-b",
      active: "nvr-b",
      rate: 120000,
      motion: false,
      fps: 0,
      upload: true,
      on: true,
      memory_bytes: 0,
      pending_bytes: 0,
      pending_segments: 0,
    },
  ],
};

const idleOverview = {
  cameras: overview.cameras.map((c) => (c.name === "front" ? { ...c, motion: false } : c)),
};

// Keep the MSE players off the real websocket: they stay in "connecting".
async function stubWebSocket(page: Page) {
  await page.addInitScript(() => {
    class FakeWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      binaryType = "";
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      url: string;
      constructor(url: string) {
        this.url = url;
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    Object.defineProperty(window, "WebSocket", { configurable: true, writable: true, value: FakeWebSocket });
  });
}

async function stubLive(page: Page, list = cameras, live = overview) {
  await stubWebSocket(page);
  await page.route("**/api/cameras", (route) => route.fulfill({ json: list }));
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: live }));
  await page.route("**/api/cameras/*/latest.jpg*", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: snapshotBody }),
  );
  await page.route("**/api/go2rtc/streams/*", (route) =>
    route.fulfill({ json: { producers: [{ medias: ["video, recvonly"] }], consumers: [] } }),
  );
}

test("Live shows that the pool has no cameras and links to Settings cameras", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
  const link = page.getByRole("link", { name: "Add cameras in Settings" });
  await expect(link).toHaveAttribute("href", /#\/settings\?tab=cameras$/);
  await link.click();
  await expect(page).toHaveURL(/#\/settings\?tab=cameras$/);
});

test("Live shows the camera wall, filters, density, stream controls and expanded view", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/");

  await expect(page.locator(".camera-card")).toHaveCount(3);
  await expect(page.getByText("Front", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Recorded here" })).toBeVisible();
  await expect(page.getByText("Recorded by nvr-b", { exact: true })).toBeVisible();
  await expect(page.getByText("Not assigned to a node", { exact: true })).toBeVisible();
  await expect(page.getByText("250 KB/s")).toBeVisible();
  await expect(page.getByText("24.0 fps")).toBeVisible();
  await expect(page.getByText("motion")).toBeVisible();
  await expect(page.getByText("active on nvr-b")).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING", { timeout: 10000 });
  await expect(page.locator(".live-counts")).toContainText("1 live · 1 elsewhere · 1 unassigned");

  // Video-only stream metadata: no audio controls.
  await expect(page.getByRole("button", { name: "Unmute Front" })).toHaveCount(0);

  // Search by name.
  const search = page.getByLabel("Search cameras");
  await search.fill("garage");
  await expect(page.locator(".camera-card")).toHaveCount(1);
  await search.fill("nothing");
  await expect(page.getByText("No cameras match the filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator(".camera-card")).toHaveCount(3);

  // Filter where cameras run.
  const pick = (label: string) => page.locator(".ant-segmented-item-label", { hasText: label }).click();
  await pick("Not here (2)");
  await expect(page.locator(".camera-card")).toHaveCount(2);
  await expect(page.getByText("Front", { exact: true })).toHaveCount(0);
  await pick("Here (1)");
  await expect(page.locator(".camera-card")).toHaveCount(1);
  await pick("All (3)");
  await expect(page.locator(".camera-card")).toHaveCount(3);

  // Grid density changes the column classes.
  await pick("Compact");
  await expect(page.locator(".ant-col-lg-6").first()).toBeVisible();
  await pick("Large");
  await expect(page.locator(".ant-col-lg-12").first()).toBeVisible();
  await pick("Cozy");
  await expect(page.locator(".ant-col-lg-8").first()).toBeVisible();

  // Pause and resume the stream.
  await page.getByRole("button", { name: "Pause Front" }).click();
  await expect(page.locator(".cam-overlay")).toHaveText("PAUSED");
  await expect(page.getByText("Stream paused")).toBeVisible();
  await page.getByRole("button", { name: "Resume Front" }).click();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING");

  // Snapshot downloads latest.jpg.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Snapshot Front" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^front-\d{8}-\d{6}\.jpg$/);
  await expect(page.getByText(/Snapshot saved: front-/)).toBeVisible();

  // Expand the camera: URL, title and dialog controls.
  await page.getByRole("button", { name: "Expand Front" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#\/\?camera=front$/);
  await expect(page).toHaveTitle("Front - Live - Aerie");
  await expect(dialog).toContainText("Runtime state");
  await expect(dialog).toContainText("Camera rate");
  await expect(dialog).toContainText("rtsp");
  await expect(dialog.getByRole("link", { name: /Events/ })).toHaveAttribute("href", /#?\/?events\?cameras=front$/);
  await expect(dialog.getByRole("button", { name: /Muted|Sound on|Unmute audio/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Fullscreen" })).toBeVisible();
  await dialog.getByRole("button", { name: "Pause" }).click();
  await expect(dialog.getByText("Stream paused")).toBeVisible();
  await dialog.getByRole("button", { name: "Resume" }).click();
  await expect(page.locator(".cam-overlay").last()).toHaveText("CONNECTING");

  // Zoom with the wheel and reset.
  const zoomStage = dialog.locator(".live-zoom-stage");
  await expect(zoomStage).toHaveAttribute("data-zoom", "1");
  await dialog.locator(".live-zoom-viewport").hover();
  await page.mouse.wheel(0, -100);
  await expect(zoomStage).toHaveAttribute("data-zoom", "1.25");
  await dialog.getByRole("button", { name: "Reset zoom" }).click();
  await expect(zoomStage).toHaveAttribute("data-zoom", "1");

  // Live stream stats panel in the modal.
  await dialog.getByRole("button", { name: "Show stream stats" }).click();
  await expect(dialog.locator(".live-stream-stats")).toContainText("Stream type");
  await expect(dialog.locator(".live-stream-stats")).toContainText("Bandwidth");

  const modalDownload = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Snapshot" }).click();
  expect((await modalDownload).suggestedFilename()).toMatch(/^front-\d{8}-\d{6}\.jpg$/);

  // Closing clears the query and the title; Back/Forward reopen the camera.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/camera=/);
  await expect(page).toHaveTitle("Live - Aerie");

  await page.getByRole("button", { name: "Expand Front" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveTitle("Live - Aerie");
  await page.goForward();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveTitle("Front - Live - Aerie");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("Live deep link opens the expanded camera and offline cards expand too", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/#/?camera=garage");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Recorded by nvr-b");
  await expect(dialog.getByRole("button", { name: "Pause" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Snapshot" })).toHaveCount(0);
  await expect(page).toHaveTitle("Garage - Live - Aerie");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveTitle("Live - Aerie");
  await page.getByRole("button", { name: "Open Garage" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Live shows stills while idle and opens a stream when auto-live is off", async ({ page }) => {
  await stubLive(page, cameras, idleOverview);
  await page.goto("/aerie/");

  await expect(page.locator(".camera-card")).toHaveCount(3);
  await expect(page.locator('.cam-media[data-live-mode="still"]')).toBeVisible();
  const still = page.locator(".cam-still img");
  await expect(still).toBeVisible();
  await expect(still).toHaveAttribute("src", /\/api\/cameras\/front\/latest\.jpg\?t=\d+$/);
  await expect(page.locator(".cam-overlay")).toHaveCount(0);

  await page.getByRole("button", { name: "Auto live" }).click();
  await expect(page.locator('.cam-media[data-live-mode="live"]')).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING");
  expect(await page.evaluate(() => localStorage.getItem("aerie-live-auto"))).toBe("off");

  await page.reload();
  await expect(page.locator('.cam-media[data-live-mode="live"]')).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING");
});

test("Live context menu toggles the stream stats overlay and omits unsupported items", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/");
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING", { timeout: 10000 });

  await page.locator(".cam-media").first().click({ button: "right" });
  const menu = page.locator(".ant-dropdown-menu").last();
  await expect(menu).toBeVisible();
  await expect(menu).toContainText("Front");
  await expect(menu).toContainText("Show stream stats");
  await expect(menu).toContainText("Reload stream");
  await expect(menu).toContainText("Snapshot");
  await expect(menu).toContainText("Expand");
  await expect(menu).not.toContainText("Disable Camera");
  await expect(menu).not.toContainText("Mute All Cameras");
  await expect(menu).not.toContainText("Debug View");

  await menu.getByText("Show stream stats").click();
  const overlay = page.locator(".live-stream-stats-compact");
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("MSE");
  await expect(overlay).toContainText("frames");

  const more = page.getByRole("button", { name: "More actions for Front" });
  await more.click();
  const menu2 = page.locator(".ant-dropdown-menu").last();
  await expect(menu2.getByText("Hide stream stats")).toBeVisible();
  const [moreBox, menuBox, cardBox] = await Promise.all([
    more.boundingBox(),
    page.locator(".ant-dropdown").last().boundingBox(),
    page.locator(".live-card-wrap").first().boundingBox(),
  ]);
  expect(moreBox && menuBox && cardBox).toBeTruthy();
  // The More actions menu opens beside its button, not at the bottom edge of the tile.
  expect(menuBox!.y).toBeGreaterThan(moreBox!.y);
  expect(Math.abs(menuBox!.x + menuBox!.width - (moreBox!.x + moreBox!.width))).toBeLessThan(40);
  expect(menuBox!.y).toBeLessThan(cardBox!.y + cardBox!.height - 20);
  await menu2.getByText("Hide stream stats").click();
  await expect(page.locator(".live-stream-stats-compact")).toHaveCount(0);
});

test("Live shows disabled, unassigned and error cameras honestly and retries errors", async ({ page }) => {
  await stubLive(
    page,
    [
      {
        name: "front",
        running_here: true,
        runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 },
      },
      {
        name: "yard",
        running_here: true,
        runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
      },
      { name: "garage", owner: "nvr-b", running_here: false },
      { name: "garden", running_here: false },
    ],
    {
      cameras: [
        { ...overview.cameras[0], name: "front", motion: true },
        {
          ...overview.cameras[1],
          name: "garden",
          owner: "lab",
          active: "",
          on: false,
          rate: 0,
          motion: false,
        },
      ],
    },
  );
  await page.goto("/aerie/");

  await expect(page.locator(".camera-card")).toHaveCount(4);
  await expect(page.getByText("connection refused")).toBeVisible();
  await expect(page.getByText("Disabled in pool", { exact: true })).toBeVisible();
  await expect(page.getByText("Assigned to nvr-b", { exact: true })).toBeVisible();
  await expect(page.getByText(/active on nvr-b|Recorded by nvr-b/)).toHaveCount(0);
  await expect(page.locator(".live-counts")).toContainText("1 live · 1 error · 1 elsewhere · 1 disabled", { timeout: 10000 });
  await expect(page.getByRole("button", { name: "Snapshot Garden" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Snapshot Garage" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Snapshot Front" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".cam-overlay-error")).toHaveText("ERROR");

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".cam-overlay-error")).toHaveText("ERROR");
});

test("Live stays legible in the light theme", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("aerie-ui-theme", "light"));
  await stubLive(page);
  await page.goto("/aerie/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".camera-card")).toHaveCount(3);
  const offBg = await page.locator(".cam-off").first().evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(offBg).toContain("241, 245, 249");
  const chipColor = await page.locator(".cam-chip").first().evaluate((el) => getComputedStyle(el).color);
  expect(chipColor).not.toBe("rgba(0, 0, 0, 0)");
});

test("Live surfaces overview failures and recovers", async ({ page }) => {
  await stubWebSocket(page);
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
  let failOverview = true;
  await page.route("**/api/aerie/overview", (route) =>
    failOverview ? route.fulfill({ status: 500, json: { message: "overview down" } }) : route.fulfill({ json: overview }),
  );
  await page.goto("/aerie/");

  await expect(page.getByText("Camera status is unavailable")).toBeVisible();
  await expect(page.getByText("overview down")).toBeVisible();
  await expect(page.getByText("– fps")).toBeVisible();
  failOverview = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Camera status is unavailable")).toHaveCount(0);
  await expect(page.getByText("250 KB/s")).toBeVisible();
});

test.describe("Live on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps the toolbar usable and toggles between list and two-column grid", async ({ page }) => {
    await stubLive(page);
    await page.goto("/aerie/");

    await expect(page.locator(".camera-card")).toHaveCount(3);
    await expect(page.getByLabel("Search cameras")).toBeVisible();
    await expect(page.getByText("All (3)", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh cameras" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Auto live" })).toBeVisible();

    const first = await page.locator(".camera-card").first().boundingBox();
    const second = await page.locator(".camera-card").nth(1).boundingBox();
    expect(first && second && second.y > first.y + first.height - 1).toBe(true);
    expect(first && first.width).toBeGreaterThan(300);

    await page.locator(".ant-segmented-item-label", { hasText: "Grid" }).click();
    await expect(page.locator(".camera-card")).toHaveCount(3);
    const g1 = await page.locator(".camera-card").first().boundingBox();
    const g2 = await page.locator(".camera-card").nth(1).boundingBox();
    expect(g1 && g2 && Math.abs(g1.y - g2.y) < 2).toBe(true);
    expect(g1 && g2 && Math.abs(g1.width - g2.width) < 2).toBe(true);
    expect(g1 && g1.width).toBeLessThan(200);
    expect(await page.evaluate(() => localStorage.getItem("aerie-live-layout"))).toBe("grid");

    await page.reload();
    await expect(page.locator(".camera-card")).toHaveCount(3);
    const r1 = await page.locator(".camera-card").first().boundingBox();
    const r2 = await page.locator(".camera-card").nth(1).boundingBox();
    expect(r1 && r2 && Math.abs(r1.y - r2.y) < 2).toBe(true);

    await page.locator(".ant-segmented-item-label", { hasText: "List" }).click();
    const l1 = await page.locator(".camera-card").first().boundingBox();
    const l2 = await page.locator(".camera-card").nth(1).boundingBox();
    expect(l1 && l2 && l2.y > l1.y + l1.height - 1).toBe(true);

    await page.getByRole("button", { name: "Open Front" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Snapshot" })).toBeVisible();
  });
});

for (const width of [320, 375, 768]) {
  test(`Live keeps thumb-sized controls and tile actions under the picture at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await stubLive(page);
    await page.route("**/api/aerie/ptz/*", (route) => route.fulfill({ json: { available: true } }));
    await page.goto("/aerie/");
    await expect(page.locator(".camera-card")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Move Front" })).toBeVisible();

    const overflow = await page.locator("#main").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    const tile = await page.evaluate(() => {
      const card = document.querySelector(".camera-card")!;
      const picture = card.querySelector("video, .cam-still")!.getBoundingClientRect();
      const buttons = Array.from(card.querySelectorAll(".cam-actions button"))
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const overlaps: string[] = [];
      for (let i = 0; i < buttons.length; i++) {
        for (let j = i + 1; j < buttons.length; j++) {
          const a = buttons[i];
          const b = buttons[j];
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (across > 0.5 && down > 0.5) overlaps.push(`${i}/${j}`);
        }
      }
      return {
        pictureBottom: picture.bottom,
        buttons: buttons.map((r) => ({ width: r.width, height: r.height, top: r.top })),
        overlaps,
      };
    });
    expect(tile.buttons.length).toBeGreaterThan(0);
    for (const b of tile.buttons) {
      expect(b.width).toBeGreaterThanOrEqual(39.5);
      expect(b.height).toBeGreaterThanOrEqual(43.5);
      expect(b.top).toBeGreaterThanOrEqual(tile.pictureBottom - 0.5);
    }
    expect(tile.overlaps).toEqual([]);

    for (const name of ["Auto live", "Refresh cameras"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(43.5);
      expect(box!.height).toBeGreaterThanOrEqual(43.5);
    }

    await page.getByRole("button", { name: "Move Front" }).click();
    const popover = page.locator(".ant-popover").last();
    await expect(popover).toBeVisible();
    // The popover grows to its size as it opens, so wait for the arrows' full size.
    const arrows = page.locator(".ptz-pad .ant-btn");
    await expect(arrows).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect.poll(async () => (await arrows.nth(i).boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(43.5);
      await expect.poll(async () => (await arrows.nth(i).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    const pop = await popover.boundingBox();
    expect(pop).not.toBeNull();
    expect(pop!.x).toBeGreaterThanOrEqual(-0.5);
    expect(pop!.x + pop!.width).toBeLessThanOrEqual(width + 0.5);
  });
}

test("Live keeps the tile actions over the picture on a desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubLive(page);
  await page.goto("/aerie/");
  await expect(page.locator(".camera-card")).toHaveCount(3);
  const box = await page.evaluate(() => {
    const card = document.querySelector(".camera-card")!;
    const picture = card.querySelector("video, .cam-still")!.getBoundingClientRect();
    const actions = card.querySelector(".cam-actions")!.getBoundingClientRect();
    return { actionsTop: actions.top, pictureBottom: picture.bottom };
  });
  expect(box.actionsTop).toBeLessThan(box.pictureBottom);
  await expect(page.getByRole("button", { name: "Expand Front" })).toBeVisible();
});

test("Live fullscreen wall keeps tooltips, menus and expansion usable", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/");
  await expect(page.locator(".camera-card")).toHaveCount(3);

  await page.getByRole("button", { name: "Fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("live-shell");

  // Tooltips and menus render inside the fullscreen element.
  await page.getByRole("button", { name: "Refresh cameras" }).hover();
  const tip = page.locator(".ant-tooltip").last();
  await expect(tip).toBeVisible();
  expect(
    await page.evaluate(() => {
      const el = document.fullscreenElement;
      const tipEl = document.querySelector(".ant-tooltip");
      return !!el && !!tipEl && el.contains(tipEl);
    }),
  ).toBe(true);

  await page.locator(".cam-media").first().click({ button: "right" });
  const menu = page.locator(".ant-dropdown-menu").last();
  await expect(menu).toBeVisible();
  expect(
    await page.evaluate(() => {
      const el = document.fullscreenElement;
      const menuEl = document.querySelector(".ant-dropdown");
      return !!el && !!menuEl && el.contains(menuEl);
    }),
  ).toBe(true);
  await menu.getByText("Expand").click();

  // Expanding from fullscreen leaves page fullscreen so the dialog is painted.
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // A tile click in fullscreen also opens the dialog, including offline cards.
  await page.getByRole("button", { name: "Fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("live-shell");
  await page.getByRole("button", { name: "Open Garage" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("button", { name: "Fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("live-shell");
  await page.getByRole("button", { name: "More actions for Front" }).click();
  const more = page.locator(".ant-dropdown-menu").last();
  await expect(more).toBeVisible();
  await page.getByRole("button", { name: "Open Front" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test("Live fullscreen expanded view keeps the Events link legible in light theme", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("aerie-ui-theme", "light"));
  await stubLive(page);
  await page.goto("/aerie/#/?camera=front");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("live-expand-stage");
  const stage = page.locator(".live-expand-stage");
  await expect(stage).toHaveClass(/is-fullscreen/);

  const link = dialog.getByRole("link", { name: /Events/ });
  await expect(link).toBeVisible();
  await expect.poll(() => link.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  const stageBackground = await stage.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(stageBackground).toBe("rgb(0, 0, 0)");
});

test("Live retries a failed still on the next refresh and recovers", async ({ page }) => {
  await page.clock.install();
  await stubWebSocket(page);
  await page.route("**/api/cameras", (route) =>
    route.fulfill({
      json: [{ name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 } }],
    }),
  );
  await page.route("**/api/aerie/overview", (route) =>
    route.fulfill({ json: { cameras: [{ ...overview.cameras[0], motion: false }] } }),
  );
  await page.route("**/api/go2rtc/streams/*", (route) =>
    route.fulfill({ json: { producers: [{ medias: ["video, recvonly"] }], consumers: [] } }),
  );
  let latestCalls = 0;
  await page.route("**/api/cameras/*/latest.jpg*", (route) => {
    latestCalls += 1;
    if (latestCalls === 1) return route.fulfill({ status: 404, json: { message: "no still yet" } });
    return route.fulfill({ status: 200, contentType: "image/png", body: snapshotBody });
  });
  await page.goto("/aerie/");

  await expect(page.getByText("No still frame available")).toBeVisible();
  await expect(page.locator(".cam-still-retry")).toHaveText("Retrying automatically");
  await page.clock.fastForward(31000);
  await expect(page.locator(".cam-still img")).toBeVisible();
  await expect(page.getByText("No still frame available")).toHaveCount(0);
  expect(latestCalls).toBe(2);
});

test("Live expanded modal closes its stream while the tab is hidden and reconnects on return", async ({ page }) => {
  await page.addInitScript(() => {
    const sockets: Array<{ url: string; closed: boolean }> = [];
    (window as unknown as { __sockets: typeof sockets }).__sockets = sockets;
    class RecordingWebSocket {
      binaryType = "";
      readyState = 0;
      closed = false;
      onopen: (() => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public url: string) {
        sockets.push(this);
      }
      send() {}
      close() {
        this.closed = true;
        this.readyState = 3;
      }
    }
    Object.defineProperty(window, "WebSocket", { configurable: true, writable: true, value: RecordingWebSocket });
  });
  await page.route("**/api/cameras", (route) =>
    route.fulfill({
      json: [{ name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 } }],
    }),
  );
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ json: overview }));
  await page.route("**/api/cameras/*/latest.jpg*", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: snapshotBody }),
  );
  await page.route("**/api/go2rtc/streams/*", (route) =>
    route.fulfill({ json: { producers: [{ medias: ["video, recvonly"] }], consumers: [] } }),
  );
  await page.goto("/aerie/#/?camera=front");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const sockets = () =>
    page.evaluate(() => (window as unknown as { __sockets: Array<{ closed: boolean }> }).__sockets);
  await expect.poll(async () => (await sockets()).length).toBe(1);
  expect((await sockets())[0].closed).toBe(false);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await sockets())[0].closed).toBe(true);
  await expect(dialog.getByText("Stream paused")).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await sockets()).length).toBe(2);
  expect((await sockets())[1].closed).toBe(false);
});

test("Live counts unassigned cameras and aligns the Not here filter", async ({ page }) => {
  await stubLive(
    page,
    [
      { name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 } },
      { name: "yard", running_here: true, runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" } },
      { name: "garage", owner: "nvr-b", running_here: false },
      { name: "garden", running_here: false },
      { name: "patio", running_here: false },
    ],
    {
      cameras: [
        { ...overview.cameras[0], name: "front", motion: true },
        { ...overview.cameras[1], name: "garage" },
        { ...overview.cameras[1], name: "yard", owner: "lab", active: "lab", rate: 0, fps: 0, motion: false, on: true },
        { ...overview.cameras[1], name: "garden", owner: "lab", active: "", rate: 0, fps: 0, motion: false, on: false },
      ],
    },
  );
  await page.goto("/aerie/");
  await expect(page.locator(".camera-card")).toHaveCount(5);
  await expect(page.locator(".live-counts")).toContainText("1 live · 1 error · 1 elsewhere · 1 disabled · 1 unassigned");
  await expect(page.getByText("Not here (3)", { exact: true })).toBeVisible();
  await page.locator(".ant-segmented-item-label", { hasText: "Not here (3)" }).click();
  await expect(page.locator(".camera-card")).toHaveCount(3);
  await expect(page.locator(".live-card-name", { hasText: "Garage" })).toBeVisible();
  await expect(page.locator(".live-card-name", { hasText: "Patio" })).toBeVisible();
  await expect(page.locator(".live-card-name", { hasText: "Front" })).toHaveCount(0);
});

test("Live labels a pool owner as assigned, not active, when overview is unavailable", async ({ page }) => {
  await stubWebSocket(page);
  await page.route("**/api/cameras", (route) =>
    route.fulfill({
      json: [
        { name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 } },
        { name: "garden", owner: "lab", running_here: false },
      ],
    }),
  );
  await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: { message: "overview down" } }));
  await page.route("**/api/cameras/*/latest.jpg*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: snapshotBody }));
  await page.route("**/api/go2rtc/streams/*", (route) =>
    route.fulfill({ json: { producers: [{ medias: ["video, recvonly"] }], consumers: [] } }),
  );
  await page.goto("/aerie/");

  await expect(page.getByText("Camera status is unavailable")).toBeVisible();
  await expect(page.getByText("Assigned to lab", { exact: true })).toBeVisible();
  await expect(page.getByText(/active on lab|Recorded by lab/)).toHaveCount(0);
});

test("Live explains an unknown camera link and keeps the fullscreen shortcut", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/#/?camera=missing");

  await expect(page.getByText("Camera not found")).toBeVisible();
  await expect(page.getByText(/No camera named "missing" is in the pool/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".camera-card")).toHaveCount(3);

  await page.keyboard.press("f");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("live-shell");
  await page.evaluate(() => document.exitFullscreen?.());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();

  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Camera not found")).toHaveCount(0);
  await expect(page).not.toHaveURL(/camera=/);
});

test.describe("Live on a 320px phone", () => {
  test.use({ viewport: { width: 320, height: 700 } });

  test("falls back to one readable column and keeps tile overlays from overlapping", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("aerie-live-layout", "grid"));
    await stubLive(
      page,
      [
        { name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 } },
        {
          name: "yard",
          running_here: true,
          runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused by rtsp://10.0.0.9/yard" },
        },
        { name: "garden", running_here: false },
      ],
      {
        cameras: [
          { ...overview.cameras[0], name: "front", motion: true },
          { ...overview.cameras[1], name: "yard", owner: "lab", active: "lab", rate: 0, fps: 0, motion: false, on: true },
        ],
      },
    );
    await page.goto("/aerie/");
    await expect(page.locator(".camera-card")).toHaveCount(3);
    await expect(page.locator(".live-card-col").first()).toHaveClass(/ant-col-xs-24/);
    const widths = await page.locator(".live-card-col").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    for (const w of widths) expect(w).toBeGreaterThan(260);
    const tops = await page.locator(".camera-card").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    expect(tops[1]).toBeGreaterThan(tops[0]);
    await expect(page.locator(".cam-overlay").first()).toHaveText("CONNECTING", { timeout: 10000 });

    const report = await page.evaluate(() => {
      const intersects = (a: DOMRect, b: DOMRect) =>
        !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      const overlaps: string[] = [];
      for (const media of Array.from(document.querySelectorAll(".cam-media"))) {
        const box = media.getBoundingClientRect();
        const overlay = media.querySelector(".cam-overlay")?.getBoundingClientRect();
        const actions = media.querySelector(".cam-actions")?.getBoundingClientRect();
        const bottom = media.querySelector(".cam-bottom")?.getBoundingClientRect();
        if (overlay && actions && intersects(overlay, actions)) overlaps.push("overlay/actions");
        if (overlay && bottom && intersects(overlay, bottom)) overlaps.push("overlay/bottom");
        if (actions && bottom && intersects(actions, bottom)) overlaps.push("actions/bottom");
        const error = media.querySelector(".cam-error-text");
        if (error) {
          const text = error.getBoundingClientRect();
          if (text.left < box.left - 1 || text.right > box.right + 1 || text.top < box.top - 1 || text.bottom > box.bottom + 1) {
            overlaps.push("error-outside");
          }
          if (bottom && intersects(text, bottom)) overlaps.push("error/bottom");
        }
      }
      return {
        overlaps,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        errorText: document.querySelector(".cam-error-text")?.textContent ?? "",
      };
    });
    expect(report.overlaps).toEqual([]);
    expect(report.overflow).toBeLessThanOrEqual(0);
    expect(report.errorText).toBe("connection refused by rtsp://10.0.0.9/yard");
  });
});
