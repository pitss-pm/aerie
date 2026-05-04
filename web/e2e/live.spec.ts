// Live with an empty pool: the container has no cameras.
import { expect, test } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

test("Live shows that the pool has no cameras", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/");
  await expect(page.getByText("No cameras in the pool.")).toBeVisible();
});
