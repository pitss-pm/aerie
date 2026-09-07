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
  await expect(page.getByText("here", { exact: true })).toBeVisible();
  await expect(page.getByText("Recorded by nvr-b", { exact: true })).toBeVisible();
  await expect(page.getByText("Not assigned to a node", { exact: true })).toBeVisible();
  await expect(page.getByText("250 KB/s")).toBeVisible();
  await expect(page.getByText("24.0 fps")).toBeVisible();
  await expect(page.getByText("motion")).toBeVisible();
  await expect(page.getByText("active on nvr-b")).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING", { timeout: 10000 });
  await expect(page.locator(".live-counts")).toContainText("1 live · 1 elsewhere");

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
  await pick("Elsewhere (2)");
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

  await page.getByRole("button", { name: "More actions for Front" }).click();
  const menu2 = page.locator(".ant-dropdown-menu").last();
  await expect(menu2.getByText("Hide stream stats")).toBeVisible();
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
  await expect(page.getByText("Recorded by nvr-b", { exact: true })).toBeVisible();
  await expect(page.locator(".live-counts")).toContainText("1 live · 1 elsewhere · 1 disabled", { timeout: 10000 });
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

    await page.getByRole("button", { name: "Expand Front" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Snapshot" })).toBeVisible();
  });
});
