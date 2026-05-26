// Live: the empty pool, the populated camera wall and its controls.
import { expect, test, type Page } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

// A tiny valid-looking JPEG for snapshot downloads.
const snapshotBody = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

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
  await page.route("**/api/cameras/*/latest.jpg", (route) =>
    route.fulfill({ status: 200, contentType: "image/jpeg", body: snapshotBody }),
  );
}

test("Live shows that the pool has no cameras", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
});

test("Live shows the camera wall, filters, density, stream controls and expanded view", async ({ page }) => {
  await stubLive(page);
  await page.goto("/aerie/");

  await expect(page.locator(".camera-card")).toHaveCount(3);
  await expect(page.getByText("front", { exact: true })).toBeVisible();
  await expect(page.getByText("here", { exact: true })).toBeVisible();
  await expect(page.getByText("Recorded by nvr-b")).toBeVisible();
  await expect(page.getByText("Recorded by another device")).toBeVisible();
  await expect(page.getByText("250 KB/s")).toBeVisible();
  await expect(page.getByText("24.0 fps")).toBeVisible();
  await expect(page.getByText("motion")).toBeVisible();
  await expect(page.getByText("active on nvr-b")).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING");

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
  await expect(page.getByText("front", { exact: true })).toHaveCount(0);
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
  await page.getByRole("button", { name: "Pause front" }).click();
  await expect(page.locator(".cam-overlay")).toHaveText("PAUSED");
  await expect(page.getByText("Stream paused")).toBeVisible();
  await page.getByRole("button", { name: "Resume front" }).click();
  await expect(page.locator(".cam-overlay")).toHaveText("CONNECTING");

  // Snapshot downloads latest.jpg.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Snapshot front" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^front-\d{8}-\d{6}\.jpg$/);
  await expect(page.getByText(/Snapshot saved: front-/)).toBeVisible();

  // Expand the camera and use the dialog controls.
  await page.getByRole("button", { name: "Expand front" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Runtime state");
  await expect(dialog).toContainText("Camera rate");
  await expect(dialog).toContainText("rtsp");
  await dialog.getByRole("button", { name: "Pause" }).click();
  await expect(dialog.getByText("Stream paused")).toBeVisible();
  await dialog.getByRole("button", { name: "Resume" }).click();
  await dialog.getByRole("button", { name: "Muted" }).click();
  await expect(dialog.getByRole("button", { name: "Sound on" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Fullscreen" })).toBeVisible();

  const modalDownload = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Snapshot" }).click();
  expect((await modalDownload).suggestedFilename()).toMatch(/^front-\d{8}-\d{6}\.jpg$/);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Live shows an offline camera and a runtime error with retry", async ({ page }) => {
  await stubLive(
    page,
    [
      {
        name: "front",
        running_here: true,
        runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
      },
      { name: "garage", owner: "nvr-b", running_here: false },
    ],
    { cameras: [] },
  );
  await page.goto("/aerie/");

  await expect(page.locator(".camera-card")).toHaveCount(2);
  await expect(page.getByText("connection refused")).toBeVisible();
  await expect(page.locator(".cam-overlay")).toHaveText("ERROR");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".cam-overlay")).toHaveText("ERROR");
  await expect(page.getByText("Recorded by nvr-b")).toBeVisible();
});

test.describe("Live on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps the toolbar usable and shows one camera per row", async ({ page }) => {
    await stubLive(page);
    await page.goto("/aerie/");

    await expect(page.locator(".camera-card")).toHaveCount(3);
    await expect(page.getByLabel("Search cameras")).toBeVisible();
    await expect(page.getByText("All (3)", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh cameras" })).toBeVisible();

    const first = await page.locator(".camera-card").first().boundingBox();
    const second = await page.locator(".camera-card").nth(1).boundingBox();
    expect(first && second && second.y > first.y + first.height - 1).toBe(true);
    expect(first && first.width).toBeGreaterThan(300);

    await page.getByRole("button", { name: "Expand front" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Snapshot" })).toBeVisible();
  });
});
