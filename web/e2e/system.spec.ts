// System: the node's own status, which carries the configured node id.
import { expect, test } from "@playwright/test";
import { emptyCamerasAsArrays } from "./support";

test("System shows the node id card", async ({ page }) => {
  await emptyCamerasAsArrays(page);
  await page.goto("/aerie/#/system");

  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByText("aerie-e2e", { exact: true })).toBeVisible();
  await expect(page.getByText("health: ok")).toBeVisible();
  await expect(page.getByText("Memory", { exact: true })).toBeVisible();
});
