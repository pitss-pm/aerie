// Playback with an empty pool: the camera select gives way to the empty state.
import { expect, test } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

test("Playback shows the camera select empty state", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/#/playback");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
});
