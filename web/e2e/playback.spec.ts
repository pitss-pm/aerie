// Playback: the camera select empty state, and the day's hours, timeline,
// recordings list and player with mocked API answers.
import { expect, test, type Page } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

test("Playback shows the camera select empty state", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
});

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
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

async function mockDay(page: Page) {
  await page.route("**/api/cameras", (route) => route.fulfill({ json: [{ name: "front", running_here: true }] }));
  await page.route(/\/api\/front\/recordings\/summary/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/api\/front\/recordings\?/, (route) => route.fulfill({ json: [recA, recB] }));
  await page.route(/\/api\/recordings\/summary/, (route) => route.fulfill({ json: { [today]: true } }));
  await page.route(/\/api\/review\/activity\/motion/, (route) =>
    route.fulfill({ json: [{ start_time: dayStart + 10 * HOUR + 300, motion: 60, camera: "front" }] }),
  );
  await page.route(/\/api\/events\?/, (route) => route.fulfill({ json: events }));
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
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();

  await expect(page.locator("video")).toHaveAttribute(
    "src",
    `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
  );
  await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeHidden();

  await page.getByRole("button", { name: /Clear selection/ }).click();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeVisible();
  await expect(page.getByText("front · 10:00:00 – 10:30:00")).toBeHidden();
  await expect(page.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeVisible();
});

test("Playback filters recordings by motion and objects", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();

  await page.locator(".ant-segmented-item", { hasText: "Motion" }).click();
  await expect(page.getByRole("cell", { name: "10:00:00", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "12:00:00", exact: true })).toHaveCount(0);
  await expect(page.getByText("1 of 2")).toBeVisible();

  await page.locator(".ant-segmented-item", { hasText: "Objects" }).click();
  await expect(page.getByText("No recordings with objects on this day.")).toBeVisible();
  await page.getByRole("button", { name: "Show all recordings" }).click();
  await expect(page.getByRole("cell", { name: "12:00:00", exact: true })).toBeVisible();
});

test("Playback selects a range on the timeline and plays hours from the strip", async ({ page }) => {
  await mockDay(page);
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
  await expect(page.locator("video")).toHaveAttribute(
    "src",
    `/vod/front/start/${(dayStart + 10 * HOUR + 900).toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
  );

  await page.getByRole("button", { name: "12:00 – 13:00: 10m 0s recorded" }).click();
  await expect(page.getByText("12:00:00 – 13:00:00 · 1h 0m")).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute(
    "src",
    `/vod/front/start/${(dayStart + 12 * HOUR).toFixed(3)}/end/${(dayStart + 13 * HOUR).toFixed(3)}/master.m3u8`,
  );

  await page.getByRole("button", { name: "02:00 – 03:00: no recordings" }).click();
  await expect(page.getByText("No recordings in 02:00–03:00.")).toBeVisible();
  await expect(page.getByText("Pick a recording or a range to watch.")).toBeVisible();
});

test("Playback navigates days and returns to today", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  const picker = page.getByLabel("Pick a day");
  await expect(picker).toHaveValue(today);
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();

  await page.getByRole("button", { name: "Next day" }).click();
  await expect(picker).toHaveValue(tomorrow);
  await expect(page.getByRole("button", { name: "Today" })).toBeEnabled();

  await page.getByRole("button", { name: "Today" }).click();
  await expect(picker).toHaveValue(today);
  await expect(page.getByRole("button", { name: "Today" })).toBeDisabled();
});

test("Playback timeline highlights event spans, zooms and plays from the minimap", async ({ page }) => {
  await mockDay(page);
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
  const minimapBox = (await minimap.boundingBox())!;
  const viewport = (await page.getByTestId("timeline-viewport").boundingBox())!;
  expect(viewport.width).toBeLessThan(minimapBox.width * 0.1);
  await page.getByRole("button", { name: "Pan later" }).click();
  await expect(page.locator(".timeline-view-range")).toHaveText("11:45 – 12:45");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
  await expect(page.locator(".review-bar")).toHaveCount(288);

  // Clicking the minimap at 10:10 seeks and plays from that recording.
  const mmBox = (await minimap.boundingBox())!;
  const t1010 = dayStart + 10 * HOUR + 600;
  await page.mouse.click(mmBox.x + ((t1010 - dayStart) / (24 * HOUR)) * mmBox.width, mmBox.y + mmBox.height / 2);
  await expect(page.locator("video")).toHaveAttribute(
    "src",
    `/vod/front/start/${t1010.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
  );
  await expect(page.getByText("10:10:00 – 10:30:00 · 20m 0s")).toBeVisible();
  await expect(page.getByText("Cursor 10:10:00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeVisible();

  // Clicking the event span plays its range from its start.
  await page.getByRole("button", { name: /Clear selection/ }).click();
  await page.getByRole("button", { name: "Event person at 10:10:00" }).click();
  await expect(page.locator("video")).toHaveAttribute(
    "src",
    `/vod/front/start/${t1010.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
  );
});

test("Playback handlebar seeks the loaded clip and keeps the selection", async ({ page }) => {
  await mockDay(page);
  await page.goto("/aerie/#/playback");
  await page.getByRole("cell", { name: "10:00:00", exact: true }).click();
  const clipSrc = `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`;
  await expect(page.locator("video")).toHaveAttribute("src", clipSrc);
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();

  const track = page.getByRole("slider", { name: "Recording timeline" });
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = page.locator(".timeline-handlebar");
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + ((dayStart + 10 * HOUR + 900 - dayStart) / (24 * HOUR)) * box.width, handleBox.y + 8, { steps: 8 });
  await expect(page.locator(".timeline-cursor-pill")).toHaveText("10:15:00");
  await page.mouse.up();

  // Seeking inside the loaded clip keeps the clip range and moves the playhead.
  await expect(page.getByText("Cursor 10:15:00")).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute("src", clipSrc);
  await expect(page.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeVisible();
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
    const minimapBox = (await page.locator(".timeline-minimap").boundingBox())!;
    const viewportBox = (await page.getByTestId("timeline-viewport").boundingBox())!;
    expect(viewportBox.width).toBeLessThan(minimapBox.width * 0.4);
    await page.getByRole("button", { name: "Reset zoom" }).click();
    await expect(page.locator(".timeline-zoom-level")).toHaveText("24h");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
