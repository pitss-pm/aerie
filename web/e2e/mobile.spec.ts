// A phone-sized viewport: the header shrinks to a hamburger that opens the nav
// drawer.
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

test("the hamburger opens the nav drawer", async ({ page }) => {
  await page.goto("/aerie/");

  const hamburger = page.getByRole("button", { name: "Menu" });
  await expect(hamburger).toBeVisible();
  await hamburger.click();

  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Events", exact: true })).toBeVisible();

  // Picking a page navigates there and closes the drawer.
  await drawer.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/#\/events$/);
  await expect(drawer).toBeHidden();
});
