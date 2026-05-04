// The app shell: the UI served at /aerie/ and its navigation.
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/aerie/");
});

test("the UI loads at /aerie/ with the Aerie title", async ({ page }) => {
  await expect(page).toHaveTitle("Aerie");
  await expect(page.getByRole("link", { name: "Aerie" })).toBeVisible();
  await expect(page.getByText("Aerie · in-memory NVR")).toBeVisible();
});

test("the nav lists the pages", async ({ page }) => {
  for (const name of ["Live", "Events", "Playback", "Review", "System"]) {
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  }
});

test("the theme button is reachable", async ({ page }) => {
  const button = page.getByRole("button", { name: "Change theme" });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await button.click();
  // The first click goes from "system" to "dark", and the choice is kept.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("aerie-ui-theme"))).toBe("dark");
});
