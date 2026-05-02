// Helpers shared by the specs.
import type { Page } from "@playwright/test";

// The API sends an empty camera list as JSON null, but the pages expect an
// array: without this, Live and Playback stay on their loading skeleton and
// System throws. Fix up the response the container itself sends, so the rest
// of every page is still the real thing. The pages are out of scope here.
export async function emptyCamerasAsArrays(page: Page) {
  await page.route("**/api/cameras", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()) ?? [] });
  });
  await page.route("**/api/aerie/stats", async (route) => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, cameras: status.cameras ?? [] } });
  });
}
