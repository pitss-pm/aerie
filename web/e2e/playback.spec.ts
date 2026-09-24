// Playback: the camera select empty state, and the day's hours, timeline,
// recordings list and player with mocked API answers. The mocked VOD endpoint
// serves a real fragmented MP4 HLS fixture generated with ffmpeg, so the MSE
// player runs for real in Chromium.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { dayBounds as zonedDayBounds, todayKey as zonedTodayKey } from "../src/lib/playback";

test("Playback shows the camera select empty state", async ({ page }) => {
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [] }));
  await page.goto("/aerie/#/playback");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
});

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
const yesterday = `${yesterdayDate.getFullYear()}-${pad(yesterdayDate.getMonth() + 1)}-${pad(yesterdayDate.getDate())}`;
const tomorrow = (() => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
})();
const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
const HOUR = 3600;

const recA = {
  id: "a",
  start_time: dayStart + 10 * HOUR,
  end_time: dayStart + 10 * HOUR + 1800,
  duration: 1800,
  segment_size: 10,
  motion: 3,
  objects: 0,
};
const recB = {
  id: "b",
  start_time: dayStart + 12 * HOUR,
  end_time: dayStart + 12 * HOUR + 600,
  duration: 600,
  segment_size: 5,
  motion: 0,
  objects: 0,
};
const summary = [
  {
    day: today,
    events: 1,
    hours: [
      { hour: "10", duration: 1800, motion: 3, events: 1, objects: 0 },
      { hour: "12", duration: 600, motion: 0, events: 0, objects: 0 },
    ],
  },
];
const events = [
  {
    id: "e1",
    camera: "front",
    label: "person",
    start_time: dayStart + 10 * HOUR + 600,
    end_time: null,
    score: 0.9,
    top_score: 0.9,
    stationary: false,
    box: [0, 0, 0, 0],
    zones: [],
    entered_zones: [],
    has_clip: false,
    has_snapshot: false,
  },
];

// --- Real HLS fixture -------------------------------------------------------
// One 30 minute fragmented MP4 with 6 second fragments (300 media segments):
// long enough to match the mocked 10:00–10:30 recording, so seeking to 10:15
// lands on fragment 50.
let fixtureDir: string | null | undefined;
function hlsFixture(): string | null {
  if (fixtureDir !== undefined) return fixtureDir;
  try {
    const dir = mkdtempSync(join(tmpdir(), "aerie-playback-hls-"));
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=5:d=1800",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-g",
        "30",
        "-keyint_min",
        "30",
        "-sc_threshold",
        "0",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "hls",
        "-hls_time",
        "6",
        "-hls_segment_type",
        "fmp4",
        "-hls_playlist_type",
        "vod",
        "-hls_list_size",
        "0",
        "-hls_segment_filename",
        join(dir, "seg%d.m4s"),
        join(dir, "master.m3u8"),
      ],
      { stdio: "ignore" },
    );
    fixtureDir = dir;
  } catch {
    fixtureDir = null;
  }
  return fixtureDir;
}

// mockVod serves the HLS fixture for any /vod/ URL and records the requested
// paths so tests can assert which fragments the player fetched.
async function mockVod(page: Page): Promise<string[]> {
  const requested: string[] = [];
  await page.route("**/vod/**", async (route) => {
    const url = new URL(route.request().url());
    requested.push(url.pathname);
    const dir = hlsFixture();
    if (!dir) return route.fulfill({ status: 503, body: "ffmpeg is not installed" });
    const file = url.pathname.split("/").pop() ?? "";
    if (file === "master.m3u8") {
      return route.fulfill({
        status: 200,
        contentType: "application/vnd.apple.mpegurl",
        body: readFileSync(join(dir, "master.m3u8")),
      });
    }
    if (file === "init.mp4") {
      return route.fulfill({ status: 200, contentType: "video/mp4", body: readFileSync(join(dir, "init.mp4")) });
    }
    if (/^seg\d+\.m4s$/.test(file)) {
      return route.fulfill({
        status: 200,
        contentType: "video/iso.segment",
        body: readFileSync(join(dir, file)),
      });
    }
    return route.fulfill({ status: 404, body: "not found" });
  });
  return requested;
}

const playlistPath = (from: number, to: number) =>
  `/vod/front/start/${from.toFixed(3)}/end/${to.toFixed(3)}/master.m3u8`;

async function expectPlaylist(vod: string[], from: number, to: number) {
  const path = playlistPath(from, to);
  await expect.poll(() => vod.includes(path)).toBe(true);
}

async function mockDay(page: Page, options: { config?: unknown; eventsSummary?: unknown; events?: unknown[] } = {}) {
  const vod = await mockVod(page);
  await page.route("**/api/config", (route) =>
    route.fulfill({ json: options.config ?? { ui: { time_format: "24hour" } } }),
  );
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
  await page.route(/\/api\/events\/summary/, (route) => route.fulfill({ json: options.eventsSummary ?? [] }));
  await page.route(/\/api\/front\/recordings\/summary/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/api\/front\/recordings\?/, (route) => route.fulfill({ json: [recA, recB] }));
  await page.route(/\/api\/recordings\/summary/, (route) => route.fulfill({ json: { [today]: true } }));
  await page.route(/\/api\/review\/activity\/motion/, (route) =>
    route.fulfill({ json: [{ start_time: dayStart + 10 * HOUR + 300, motion: 60, camera: "front" }] }),
  );
  await page.route(/\/api\/events\?/, (route) => route.fulfill({ json: options.events ?? events }));
  return { vod };
}

test("Playback shows the day's hours, timeline and recordings", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");

  await expect(page.getByText("2 recordings · 40m 0s · 15.7 MB · 1 with motion")).toBeVisible();
  await expect(page.getByText("40m 0s recorded · 3 motion · 1 event")).toBeVisible();
  await expect(page.getByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" })).toBeVisible();
  await expect(page.getByRole("button", { name: "02:00 – 03:00: no recordings" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Recording timeline" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Event person at 10:10:00" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "12:00:00", exact: true })).toBeVisible();
  await expect(page.getByLabel("Pick a day")).toHaveValue(today);
});

test("Playback plays a recording from the list and clears the selection", async ({ page }) => {
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();

  await expectPlaylist(vod, recA.start_time, recA.end_time);
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeHidden();

  await page.getByRole("button", { name: /Clear selection/ }).click();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeVisible();
  await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeHidden();
  await expect(page.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeVisible();
  await expect(page.locator("video")).not.toHaveAttribute("src", /^blob:/);
});

test("Playback filters recordings by motion and objects", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();

  await page.locator(".ant-segmented-item", { hasText: "Motion" }).click();
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "12:00:00", exact: true })).toHaveCount(0);
  await expect(page.getByText("1 of 2")).toBeVisible();
  await expect(page.getByText("1 recording · 30m 0s · 10.5 MB · 1 with motion (filtered)")).toBeVisible();

  await page.locator(".ant-segmented-item", { hasText: "Objects" }).click();
  await expect(page.getByText("No recordings with objects on this day.")).toBeVisible();
  await page.getByRole("button", { name: "Show all recordings" }).click();
  await expect(page.getByRole("cell", { name: "12:00:00", exact: true })).toBeVisible();
});

test("Playback selects a range on the timeline and plays hours from the strip", async ({ page }) => {
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();

  const track = page.getByRole("slider", { name: "Recording timeline" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const y = box.y + box.height / 2;
  const xAt = (hour: number) => box.x + (box.width * hour) / 24;
  await page.mouse.move(xAt(10.25), y);
  await page.mouse.down();
  await page.mouse.move(xAt(10.35), y, { steps: 4 });
  await page.mouse.move(xAt(10.5), y, { steps: 4 });
  await page.mouse.up();

  await expect(page.getByText("10:15:00 – 10:30:00 · 15m 0s")).toBeVisible();
  await expectPlaylist(vod, dayStart + 10 * HOUR + 900, recA.end_time);
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);

  await page.getByRole("button", { name: "12:00 – 13:00: 10m 0s recorded" }).click();
  await expect(page.getByText("12:00:00 – 13:00:00 · 1h 0m")).toBeVisible();
  await expectPlaylist(vod, dayStart + 12 * HOUR, dayStart + 13 * HOUR);

  await page.getByRole("button", { name: "02:00 – 03:00: no recordings" }).click();
  await expect(page.getByText("No recordings in 02:00–03:00.")).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeVisible();
});

test("Playback navigates to earlier days and back to today, never into the future", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  const picker = page.getByLabel("Pick a day");
  await expect(picker).toHaveValue(today);
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();

  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(picker).toHaveValue(yesterday);
  await expect(page.getByRole("button", { name: "Today" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Next day" })).toBeEnabled();

  await page.getByRole("button", { name: "Today" }).click();
  await expect(picker).toHaveValue(today);
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();
  expect(tomorrow).not.toBe(today);
});

test("Playback timeline highlights event spans, zooms and plays from the minimap", async ({ page }) => {
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeVisible();

  const track = page.getByRole("slider", { name: "Recording timeline" });
  await expect(track).toBeVisible();
  await expect(page.locator(".review-marker")).toHaveCount(1);
  await expect(page.locator(".timeline-recording")).toHaveCount(2);
  const legend = page.locator(".timeline-legend");
  await expect(legend).toContainText("Recording");
  await expect(legend).toContainText("Motion");
  await expect(legend).toContainText("Event");
  await expect(legend).toContainText("person");
  await expect(page.locator(".timeline-minimap-event")).toHaveCount(1);
  await expect(page.getByTestId("timeline-viewport")).toBeVisible();

  // The event span covers its full duration and has a hover tooltip.
  await track.scrollIntoViewIfNeeded();
  const marker = page.locator(".review-marker");
  const markerBox = (await marker.boundingBox())!;
  expect(markerBox.width).toBeGreaterThanOrEqual(5);
  await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("person · front");
  await expect(tip).toContainText("10:10 – ongoing");
  await expect(tip).toContainText("Click to play this event");
  await page.mouse.move(5, 5);

  // Zoom in to the one hour window and pan; the minimap viewport follows.
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  await zoomIn.click();
  await zoomIn.click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("1h");
  await expect(page.locator(".timeline-view-range")).toHaveText("11:30 – 12:30");
  await expect(page.locator(".review-bar")).toHaveCount(12);
  const minimap = page.locator(".timeline-minimap");
  await expect
    .poll(async () => {
      const minimapBox = (await minimap.boundingBox())!;
      const viewport = (await page.getByTestId("timeline-viewport").boundingBox())!;
      return viewport.width / minimapBox.width;
    })
    .toBeLessThan(0.1);
  await page.getByRole("button", { name: "Pan later" }).click();
  await expect(page.locator(".timeline-view-range")).toHaveText("11:45 – 12:45");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
  await expect(page.locator(".review-bar")).toHaveCount(288);

  // Clicking the minimap at 10:10 seeks and plays from that recording.
  const mmBox = (await minimap.boundingBox())!;
  const t1010 = dayStart + 10 * HOUR + 600;
  await page.mouse.click(mmBox.x + ((t1010 - dayStart) / (24 * HOUR)) * mmBox.width, mmBox.y + mmBox.height / 2);
  await expectPlaylist(vod, t1010, recA.end_time);
  await expect(page.getByText("10:10:00 – 10:30:00 · 20m 0s")).toBeVisible();
  await expect(page.getByText("Cursor 10:10:00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();

  // Clicking the event span plays its range from its start.
  await page.getByRole("button", { name: /Clear selection/ }).click();
  await page.getByRole("button", { name: "Event person at 10:10:00" }).click();
  await expect(page.getByText("10:10:00 – 10:30:00 · 20m 0s")).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
});

test("Playback handlebar seeks the loaded clip and keeps the selection", async ({ page }) => {
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  const clipPath = playlistPath(recA.start_time, recA.end_time);
  await expectPlaylist(vod, recA.start_time, recA.end_time);
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();

  const track = page.getByRole("slider", { name: "Recording timeline" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = page.locator(".timeline-handlebar");
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + ((dayStart + 10 * HOUR + 900 - dayStart) / (24 * HOUR)) * box.width, handleBox.y + 8, { steps: 8 });
  // While dragging, the scrub overlay shows the target and the video has not been seeked yet.
  await expect(page.getByTestId("scrub-overlay")).toBeVisible();
  await expect(page.getByTestId("scrub-overlay")).toContainText(/10:1[45]:\d\d/);
  expect(await page.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeLessThan(5);
  await page.mouse.up();

  // Seeking inside the loaded clip keeps the clip range, moves the playhead and seeks once.
  await expect(page.getByText(/Cursor 10:1[45]:\d\d/)).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();
  await expect.poll(() => page.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(850);
  expect(vod.filter((p) => p === clipPath)).toHaveLength(1);
});

test("Playback keyboard shortcuts play, seek, mute and expand", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  const video = page.locator("video");
  await expect(video).toHaveAttribute("src", /^blob:/);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(page.getByLabel("Playback time")).toHaveText(/^0:1\d \/ 30:00$/);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByLabel("Playback time")).toHaveText(/^0:1\d \/ 30:00$/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByLabel("Playback time")).toHaveText(/^0:0\d \/ 30:00$/);

  expect(await video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(true);
  await page.keyboard.press("m");
  expect(await video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(false);
  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();

  await page.keyboard.press("f");
  await expect(page.getByRole("dialog", { name: "Fullscreen player" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Exit fullscreen/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Fullscreen player" })).toHaveCount(0);

  // Typing in the range picker inputs does not trigger player shortcuts.
  const before = await page.getByLabel("Playback time").textContent();
  await page.locator(".ant-picker-range input").first().click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("m");
  await expect(page.getByLabel("Playback time")).toHaveText(before ?? "");
  await expect(video).toHaveAttribute("src", /^blob:/);
});

test("Playback deep links and Back/Forward restore the view", async ({ page }) => {
  const { vod } = await mockDay(page);
  const from = Math.round(recA.start_time * 1000) / 1000;
  const to = Math.round(recA.end_time * 1000) / 1000;
  await page.goto(`/aerie/#/playback?camera=front&day=${today}&from=${from}&to=${to}&filter=motion`);

  await expectPlaylist(vod, recA.start_time, recA.end_time);
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("1 of 2")).toBeVisible();
  await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeVisible();
  await expect(page.getByLabel("Pick a day")).toHaveValue(today);
  await expect(
    page.locator(".ant-card", { hasText: "Recordings" }).locator(".ant-segmented-item-selected"),
  ).toHaveText("Motion");

  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByLabel("Pick a day")).toHaveValue(yesterday);
  await expect(page).toHaveURL(new RegExp(`day=${yesterday}`));

  await page.goBack();
  await expect(page.getByLabel("Pick a day")).toHaveValue(today);
  await expect(page.getByText("1 of 2")).toBeVisible();
  await expect(
    page.locator(".ant-card", { hasText: "Recordings" }).locator(".ant-segmented-item-selected"),
  ).toHaveText("Motion");

  await page.goForward();
  await expect(page.getByLabel("Pick a day")).toHaveValue(yesterday);
});

test("Playback scrubber defers the HLS seek until release and shows the target time", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  const video = page.locator("video");
  await expect(video).toHaveAttribute("src", /^blob:/);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  const range = page.getByLabel("Seek within the recording");
  const box = (await range.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 8 });
  await expect(page.getByTestId("scrub-overlay")).toBeVisible();
  await expect(page.getByTestId("scrub-overlay")).toContainText("Release to seek");
  await expect(page.getByTestId("scrub-overlay")).toContainText(/1\d:\d\d:\d\d/);
  // The video was not seeked while dragging.
  expect(await video.evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeLessThan(5);
  await page.mouse.up();
  await expect(page.getByTestId("scrub-overlay")).toHaveCount(0);
  // One seek to about 60% of the 30 minute clip.
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(1000);
});

test("Playback remembers playback speed and mute across a page reload", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  const video = page.locator("video");
  await expect(video).toHaveAttribute("src", /^blob:/);
  await page.locator(".ant-segmented-item", { hasText: "16×" }).click();
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).playbackRate)).toBe(16);
  await page.getByRole("button", { name: "Unmute" }).click();
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(false);

  await page.reload();
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  await expect(video).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).playbackRate)).toBe(16);
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(false);
  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();
  await expect(page.locator(".ant-segmented-item-selected", { hasText: "16×" })).toBeVisible();
});

test("Playback range picker rejects a cross-midnight pick", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  const start = page.getByPlaceholder("Start time");
  const end = page.getByPlaceholder("End time");
  await start.click();
  await start.fill("23:00:00");
  await page.keyboard.press("Enter");
  await end.fill("01:00:00");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByText("The range must end after it starts on the same day.")).toBeVisible();
  await expect(page.getByText(/\(\+1d\)/)).toHaveCount(0);
  await expect(page.locator("video")).not.toHaveAttribute("src", /^blob:/);
});

test("Playback calendar disables future dates and marks event days", async ({ page }) => {
  await mockDay(page, {
    eventsSummary: [{ camera: "front", label: "motion", day: yesterday, count: 2 }],
  });
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  await page.getByLabel("Pick a day").click();
  const dropdown = page.locator(".ant-picker-dropdown");
  await expect(dropdown).toBeVisible();
  await expect(dropdown.locator(`.ant-picker-cell[title="${tomorrow}"]`)).toHaveClass(/ant-picker-cell-disabled/);
  await expect(dropdown.locator('[data-marker="event"][title="2 events"]')).toBeVisible();
  await expect(dropdown.locator('[data-marker="recording"]').first()).toBeVisible();
});

test("Playback follows ui.time_format 12hour from /api/config", async ({ page }) => {
  await mockDay(page, { config: { ui: { time_format: "12hour" } } });
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00 AM", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "10:00 AM – 11:00 AM: 30m 0s recorded, 3 motion, 1 event" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Event person at 10:10:00 AM" })).toBeVisible();
  await page.getByRole("cell", { name: "10:00:00 AM", exact: true }).click();
  await expect(page.getByText("front · 10:00:00 AM – 10:30:00 AM")).toBeVisible();
  await expect(page.getByText("Cursor 10:00:00 AM")).toBeVisible();
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("10:00:00 AM");
});

test("Playback uses the MSE loader on Chromium instead of native HLS", async ({ page }) => {
  test.skip(!hlsFixture(), "ffmpeg is required to generate the HLS fixture");
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  // Chromium reports canPlayType("application/vnd.apple.mpegurl") === "maybe",
  // but the player must still use MSE: blob source, playlist and fragments fetched.
  const src = await page.locator("video").evaluate((v) => (v as HTMLVideoElement).src);
  expect(src).toMatch(/^blob:/);
  expect(src).not.toContain("master.m3u8");
  await expectPlaylist(vod, recA.start_time, recA.end_time);
  await expect.poll(() => vod.some((p) => p.endsWith("/init.mp4"))).toBe(true);
  await expect.poll(() => vod.some((p) => p.endsWith("/seg0.m4s"))).toBe(true);
  await expect(page.getByText("The recording cannot be played")).toHaveCount(0);
});

test("Playback far seek fetches only the target fragments and their lookahead", async ({ page }) => {
  test.skip(!hlsFixture(), "ffmpeg is required to generate the HLS fixture");
  const { vod } = await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);
  // The first load buffers a 30 s lookahead (fragments 0..4, 6 s each) and then
  // continues as playback advances.
  await expect.poll(() => vod.some((p) => p.endsWith("/seg4.m4s"))).toBe(true);
  await expect.poll(() => vod.some((p) => p.endsWith("/init.mp4"))).toBe(true);
  vod.length = 0;

  // Drag the handlebar to 10:15, which is 900 s into the clip: fragment 150 (6 s each).
  const track = page.getByRole("slider", { name: "Recording timeline" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = page.locator(".timeline-handlebar");
  const hb = (await handle.boundingBox())!;
  const xAt = (hour: number) => box.x + (box.width * hour) / 24;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(xAt(10.25), hb.y + 8, { steps: 8 });
  await page.mouse.up();

  // The release lands near 10:15; work out the exact fragment from the cursor.
  const cursorText = (await page.getByText(/Cursor 10:1[45]:\d\d/).textContent()) ?? "";
  const parts = /Cursor (\d\d):(\d\d):(\d\d)/.exec(cursorText);
  expect(parts).not.toBeNull();
  const targetSeconds = Number(parts![1]) * 3600 + Number(parts![2]) * 60 + Number(parts![3]) - 10 * HOUR;
  expect(targetSeconds).toBeGreaterThanOrEqual(870);
  expect(targetSeconds).toBeLessThanOrEqual(905);
  // Fragments are 6 s each; 30 s of lookahead is five fragments after the target.
  const targetIdx = Math.floor(targetSeconds / 6);
  await expect.poll(() => vod.some((p) => p.endsWith(`/seg${targetIdx}.m4s`)), { timeout: 5000 }).toBe(true);
  await expect.poll(() => vod.some((p) => p.endsWith(`/seg${targetIdx + 5}.m4s`))).toBe(true);
  const indexes = vod
    .map((p) => Number(/seg(\d+)\.m4s$/.exec(p)?.[1]))
    .filter((n) => Number.isFinite(n));
  // Only fragments at or after the target were requested: none of the earlier ones.
  expect(indexes.every((i) => i >= targetIdx)).toBe(true);
  expect(indexes.length).toBeLessThan(10);
  expect(indexes).toContain(targetIdx);

  // The video actually seeks there and keeps playing.
  await expect
    .poll(() => page.locator("video").evaluate((v) => (v as HTMLVideoElement).currentTime), { timeout: 5000 })
    .toBeGreaterThan(870);
  await expect.poll(() => page.locator("video").evaluate((v) => (v as HTMLVideoElement).paused)).toBe(false);
});

test("Playback shows all 153 retained events instead of truncating at 100", async ({ page }) => {
  const many = Array.from({ length: 153 }, (_, i) => ({
    ...events[0],
    id: `e${i}`,
    start_time: dayStart + 10 * HOUR + i,
  }));
  await mockDay(page, { events: many });
  await page.goto("/aerie/#/playback");
  await expect(page.locator(".review-marker")).toHaveCount(153);
  await expect(page.getByRole("button", { name: "Event person at 10:00:00" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Event person at 10:02:32" })).toBeVisible();
});

test("Playback seeking to an empty time stops the old clip and keeps the cursor", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  await expect(page.locator("video")).toHaveAttribute("src", /^blob:/);

  const track = page.getByRole("slider", { name: "Recording timeline" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  await page.mouse.click(box.x + (box.width * 2) / 24, box.y + box.height / 2);
  await expect(page.getByText("No recording at 02:00:00.")).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeVisible();
  await expect(page.locator("video")).not.toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("Cursor 02:00:00")).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByText("Cursor 02:00:00")).toBeVisible();
});

test("Playback download clip saves the selected range as an MP4", async ({ page }) => {
  const { vod } = await mockDay(page);
  let clipRequests = 0;
  await page.route("**/api/front/start/*/end/*/clip.mp4", (route) => {
    clipRequests++;
    return route.fulfill({
      status: 200,
      contentType: "video/mp4",
      body: Buffer.from("00000018667479706d703432000000006d70343269736f6d", "hex"),
    });
  });
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("button", { name: "Download clip" })).toBeDisabled();
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  await expectPlaylist(vod, recA.start_time, recA.end_time);
  await expect(page.getByRole("button", { name: "Download clip" })).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download clip" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^aerie-front-\d{8}-\d{6}\.mp4$/);
  expect(clipRequests).toBe(1);
});

test("Playback shows section errors with retries instead of an empty day", async ({ page }) => {
  const vod = await mockVod(page);
  let summaryFails = true;
  let motionFails = true;
  await page.route("**/api/config", (route) => route.fulfill({ json: { ui: { time_format: "24hour" } } }));
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
  await page.route(/\/api\/events\/summary/, (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/front\/recordings\/summary/, (route) =>
    summaryFails ? route.fulfill({ status: 500, json: { message: "summary down" } }) : route.fulfill({ json: summary }),
  );
  await page.route(/\/api\/front\/recordings\?/, (route) => route.fulfill({ json: [recA, recB] }));
  await page.route(/\/api\/recordings\/summary/, (route) => route.fulfill({ json: { [today]: true } }));
  await page.route(/\/api\/review\/activity\/motion/, (route) =>
    motionFails
      ? route.fulfill({ status: 500, json: { message: "motion down" } })
      : route.fulfill({ json: [{ start_time: dayStart + 10 * HOUR + 300, motion: 60, camera: "front" }] }),
  );
  await page.route(/\/api\/events\?/, (route) => route.fulfill({ json: events }));
  await page.goto("/aerie/#/playback");

  await expect(page.getByText("The hour summary cannot be read")).toBeVisible();
  await expect(page.getByText("Some timeline data could not be read")).toBeVisible();
  // With the summary unavailable, picking an hour says so instead of claiming it is empty.
  await page.getByRole("button", { name: "10:00 – 11:00: no recordings" }).click();
  await expect(page.getByText("The hour summary is unavailable.")).toBeVisible();

  summaryFails = false;
  motionFails = false;
  await page
    .locator(".ant-alert", { hasText: "The hour summary cannot be read" })
    .getByRole("button", { name: "Try again" })
    .click();
  await expect(page.getByText("The hour summary cannot be read")).toHaveCount(0);
  await page
    .locator(".ant-alert", { hasText: "Some timeline data could not be read" })
    .getByRole("button", { name: "Try again" })
    .click();
  await expect(page.getByText("Some timeline data could not be read")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" })).toBeEnabled();
  void vod;
});

test("Playback reopens an at= jump after Back from another hour", async ({ page }) => {
  const { vod } = await mockDay(page);
  const at = recA.start_time + 60; // 10:01:00
  await page.goto(`/aerie/#/playback?camera=front&day=${today}&at=${at}`);
  await expect(page.getByText("front · 10:01:00 – 10:30:00")).toBeVisible();
  await expectPlaylist(vod, at, recA.end_time);
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();

  // Pick hour 12 (pushes a from/to entry), then go Back to the at= entry.
  await page.getByRole("button", { name: /^12:00 – 13:00/ }).click();
  await expect(page.getByText("front · 12:00:00 – 13:00:00")).toBeVisible();
  await page.goBack();
  // The jump resolves immediately, not on the next 30 s recordings poll.
  await expect(page.getByText("front · 10:01:00 – 10:30:00")).toBeVisible({ timeout: 1000 });
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toHaveCount(0);
  await expectPlaylist(vod, at, recA.end_time);

  // Forward and Back again keeps resolving.
  await page.goForward();
  await expect(page.getByText("front · 12:00:00 – 13:00:00")).toBeVisible({ timeout: 1000 });
  await page.goBack();
  await expect(page.getByText("front · 10:01:00 – 10:30:00")).toBeVisible({ timeout: 1000 });
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();
});

test("Playback at= on a recording boundary plays the following recording", async ({ page }) => {
  const { vod } = await mockDay(page);
  const boundary = dayStart + 10 * HOUR + 600; // 10:10:00
  const first = { ...recA, id: "first", start_time: boundary - 600, end_time: boundary, duration: 600 };
  const second = { ...recB, id: "second", start_time: boundary, end_time: boundary + 600, duration: 600 };
  await page.route(/\/api\/front\/recordings\?/, (route) => route.fulfill({ json: [first, second] }));
  await page.goto(`/aerie/#/playback?camera=front&day=${today}&at=${boundary}`);
  await expect(page.getByText("front · 10:10:00 – 10:20:00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playing the recording at 10:10:00" })).toBeVisible();
  await expectPlaylist(vod, boundary, boundary + 600);
  expect(vod.some((p) => p.includes(`/start/${boundary.toFixed(3)}/end/${boundary.toFixed(3)}/`))).toBe(false);
});

test("Playback falls back to the browser timezone for an invalid ui.timezone", async ({ page }) => {
  await mockDay(page, { config: { ui: { time_format: "24hour", timezone: "Mars/Olympus" } } });
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  await expect(page.getByLabel("Pick a day")).toHaveValue(today);
});

test.describe("Playback with a configured timezone behind the browser date", () => {
  test.use({ timezoneId: "Asia/Calcutta" });

  test("opens the configured timezone's today and Now plays there", async ({ page }) => {
    const now = Math.floor(Date.now() / 1000);
    const browserToday = zonedTodayKey("Asia/Calcutta", now);
    const tz = ["Pacific/Midway", "Pacific/Kiritimati"].find((z) => zonedTodayKey(z, now) !== browserToday)!;
    const tzToday = zonedTodayKey(tz, now);
    expect(tzToday).not.toBe(browserToday);
    const [from] = zonedDayBounds(tzToday, tz);
    const recNow = { id: "now", start_time: now - 600, end_time: now + 60, duration: 660, segment_size: 1, motion: 1, objects: 0 };
    const recMorning = { id: "m", start_time: from + 10 * HOUR, end_time: from + 10 * HOUR + 1800, duration: 1800, segment_size: 2, motion: 2, objects: 0 };
    const vod = await mockVod(page);
    await page.route("**/api/config", (route) =>
      route.fulfill({ json: { ui: { time_format: "24hour", timezone: tz } } }),
    );
    await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
    await page.route(/\/api\/events\/summary/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/front\/recordings\/summary/, (route) =>
      route.fulfill({
        json: [
          {
            day: tzToday,
            events: 0,
            hours: [
              { hour: "10", duration: 1800, motion: 2, events: 0, objects: 0 },
              { hour: "23", duration: 600, motion: 1, events: 0, objects: 0 },
            ],
          },
        ],
      }),
    );
    await page.route(/\/api\/front\/recordings\?/, (route) => {
      const after = Number(new URL(route.request().url()).searchParams.get("after"));
      return route.fulfill({ json: after === from ? [recNow, recMorning] : [] });
    });
    await page.route(/\/api\/recordings\/summary/, (route) => route.fulfill({ json: { [tzToday]: true } }));
    await page.route(/\/api\/review\/activity\/motion/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/events\?/, (route) => route.fulfill({ json: [] }));

    await page.goto("/aerie/#/playback");
    await expect(page.getByLabel("Pick a day")).toHaveValue(tzToday);
    await expect(page.getByText(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Next day" })).toBeDisabled();

    await page.getByRole("button", { name: /Now/ }).click();
    await expect(page.getByRole("button", { name: /^Playing the recording at / })).toBeVisible();
    await expect(page.getByText(/No recording at/)).toHaveCount(0);
    await expect(page.getByText(/front · \d\d:\d\d:\d\d – \d\d:\d\d:\d\d/)).toBeVisible();
    await expect(page.getByLabel("Pick a day")).toHaveValue(tzToday);
    await expect
      .poll(() => {
        const paths = vod.filter((p) => p.endsWith("/master.m3u8") && p.startsWith("/vod/front/start/"));
        if (paths.length === 0) return false;
        const m = /start\/(\d+\.\d+)\/end\/(\d+\.\d+)\//.exec(paths[paths.length - 1]);
        if (!m) return false;
        const start = Number(m[1]) === now - 300 || Math.abs(Number(m[1]) - (now - 300)) <= 2;
        const end = Number(m[2]) === now || Math.abs(Number(m[2]) - now) <= 2;
        return start && end;
      })
      .toBe(true);
  });

  test("formats ruler ticks in UTC and the range picker round-trips configured times", async ({ page }) => {
    const day = "2026-12-20";
    const [from] = zonedDayBounds(day, "UTC");
    const start = from + 10 * HOUR;
    const end = start + 1800;
    const recUTC = { id: "u", start_time: start, end_time: end, duration: 1800, segment_size: 2, motion: 2, objects: 0 };
    await mockVod(page);
    await page.route("**/api/config", (route) =>
      route.fulfill({ json: { ui: { time_format: "24hour", timezone: "UTC" } } }),
    );
    await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
    await page.route(/\/api\/events\/summary/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/front\/recordings\/summary/, (route) =>
      route.fulfill({
        json: [{ day, events: 0, hours: [{ hour: "10", duration: 1800, motion: 2, events: 0, objects: 0 }] }],
      }),
    );
    await page.route(/\/api\/front\/recordings\?/, (route) => route.fulfill({ json: [recUTC] }));
    await page.route(/\/api\/recordings\/summary/, (route) => route.fulfill({ json: { [day]: true } }));
    await page.route(/\/api\/review\/activity\/motion/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/api\/events\?/, (route) => route.fulfill({ json: [] }));

    await page.goto(`/aerie/#/playback?camera=front&day=${day}`);
    await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
    const expected = ["00:00", "02:00", "04:00", "06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00", "24:00"];
    await expect.poll(() => page.locator(".timeline-tick-label").allTextContents()).toEqual(expected);

    await page.goto(`/aerie/#/playback?camera=front&day=${day}&from=${start}&to=${end}`);
    await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeVisible();
    const inputs = page.locator(".ant-picker-range input");
    await expect(inputs).toHaveCount(2);
    expect(await inputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual([
      "10:00:00",
      "10:30:00",
    ]);

    const startInput = page.getByPlaceholder("Start time");
    await startInput.click();
    await startInput.fill("10:15:00");
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("End time").fill("10:20:00");
    await page.keyboard.press("Enter");
    await expect(page.getByText("front · 10:15:00 – 10:20:00")).toBeVisible();
    expect(await inputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual([
      "10:15:00",
      "10:20:00",
    ]);
    await expect.poll(() => page.evaluate(() => location.hash)).toContain(`from=${start + 900}`);
    await expect.poll(() => page.evaluate(() => location.hash)).toContain(`to=${start + 1200}`);
  });
});

test.describe("Playback on Safari", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  });

  test("keeps a Settings default above 2x within Safari's rates", async ({ page }) => {
    await mockDay(page);
    await page.addInitScript(() => localStorage.setItem("playbackRate", "8"));
    await page.goto("/aerie/#/playback");
    await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
    const speedOptions = page.locator(".ant-segmented-item", { hasText: "×" });
    await expect(speedOptions).toHaveText(["0.5×", "1×", "2×"]);
    const selectedSpeed = page.locator(".ant-segmented-item-selected", { hasText: "×" });
    await expect(selectedSpeed).toHaveText("1×");
    await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
    await expect.poll(() => page.locator("video").evaluate((v) => (v as HTMLVideoElement).playbackRate)).toBe(1);
    await expect(selectedSpeed).toHaveText("1×");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Playback lays out the player, timeline and recordings at 390px", async ({ page }) => {
    await mockDay(page);
    await page.goto("/aerie/#/playback");
    await expect(page.locator("video")).toBeVisible();
    await expect(page.getByRole("slider", { name: "Recording timeline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save snapshot" })).toBeVisible();

    await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
    await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save snapshot" })).toBeEnabled();
    // The shared timeline's zoom controls and minimap fit the phone width.
    await expect(page.locator(".timeline-minimap")).toBeVisible();
    await expect(page.locator(".timeline-handlebar")).toBeVisible();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("6h");
    await expect
      .poll(async () => {
        const minimapBox = (await page.locator(".timeline-minimap").boundingBox())!;
        const viewportBox = (await page.getByTestId("timeline-viewport").boundingBox())!;
        return viewportBox.width / minimapBox.width;
      })
      .toBeLessThan(0.4);
    await page.getByRole("button", { name: "Reset zoom" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
