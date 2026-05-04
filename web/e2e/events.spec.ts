// Events with nothing recorded: the table's headers and its empty state.
import { expect, test } from "@playwright/test";

test("Events shows the table headers and the empty state", async ({ page }) => {
  await page.goto("/aerie/#/events");

  const head = page.locator(".ant-table-thead");
  for (const name of ["Time", "Picture", "Camera", "Label", "Score", "State"]) {
    await expect(head.locator("th", { hasText: name })).toBeVisible();
  }

  const placeholder = page.locator(".ant-table-placeholder");
  await expect(placeholder).toBeVisible();
  await expect(placeholder.locator(".ant-empty-description")).toHaveText("No data");
});
