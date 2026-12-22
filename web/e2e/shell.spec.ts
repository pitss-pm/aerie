// Shell behavior that spans routes and the Go server: sign in/out, static
// redirects/links, theme interop/anti-flash and cache headers.
import { expect, test } from "@playwright/test";

test.describe("cache and security headers", () => {
  test("the built app, hashed assets and static files carry the deployed header policy", async ({ request }) => {
    const index = await request.get("/aerie/", { maxRedirects: 0 });
    expect(index.status()).toBe(200);
    expect(index.headers()["cache-control"]).toBe("no-store");
    expect(index.headers()["x-frame-options"]).toBe("SAMEORIGIN");
    const html = await index.text();
    expect(html).toContain('name="theme-color"');
    expect(html).toContain("dataset.theme");

    const assetMatch = html.match(/\/aerie\/assets\/[^"']+\.(?:js|css)/);
    expect(assetMatch, "built index references a hashed asset").not.toBeNull();
    const asset = await request.get(assetMatch![0], { maxRedirects: 0 });
    expect(asset.status()).toBe(200);
    expect(asset.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");

    const logo = await request.get("/aerie/logo.svg", { maxRedirects: 0 });
    expect(logo.status()).toBe(200);
    expect(logo.headers()["cache-control"]).toBe("no-cache");
    expect(logo.headers()["content-type"]).toBe("image/svg+xml");

    const menu = await request.get("/aerie/menu.js", { maxRedirects: 0 });
    expect(menu.status()).toBe(200);
    expect(menu.headers()["cache-control"]).toBe("no-cache");

    const missing = await request.get("/aerie/nope.js", { maxRedirects: 0 });
    expect(missing.status()).toBe(404);
    expect(missing.headers()["cache-control"]).toBe("no-cache");
  });
});

test.describe("static navigation and redirects", () => {
  test("/aerie/storage redirects into the SPA Settings storage tab", async ({ request }) => {
    const r = await request.get("/aerie/storage", { maxRedirects: 0 });
    expect(r.status()).toBe(302);
    expect(r.headers()["location"]).toBe("/aerie/#/settings?tab=storage");
  });

  test("the old settings and mesh addresses redirect into the app with their query", async ({ page, request }) => {
    for (const [from, to] of [
      ["/aerie/settings", "/aerie/#/settings"],
      ["/aerie/settings?tab=memory", "/aerie/#/settings?tab=memory"],
      ["/aerie/mesh", "/aerie/#/mesh"],
    ]) {
      const r = await request.get(from, { maxRedirects: 0 });
      expect(r.status()).toBe(302);
      expect(r.headers()["location"]).toBe(to);
    }

    await page.addInitScript(() => {
      localStorage.setItem("aerie-ui-theme", "dark");
    });
    await page.goto("/aerie/settings?tab=memory");
    await expect(page).toHaveURL(/\/aerie\/#\/settings\?tab=memory$/);
    await expect(page.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");

    await page.goto("/aerie/mesh");
    await expect(page).toHaveURL(/\/aerie\/#\/mesh$/);
    await expect(page.getByRole("heading", { name: "Mesh", level: 1 })).toBeVisible();
  });

  test("the old mesh address lands on the app, which honours a JSON aerie-ui-theme value", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("aerie-ui-theme", JSON.stringify({ theme: "dark", colorScheme: "blue" }));
    });
    await page.goto("/aerie/mesh");
    await expect(page).toHaveURL(/\/aerie\/#\/mesh$/);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  });
});

test.describe("sign in and sign out", () => {
  test("the sign-out control is visible in the shell and returns to /login", async ({ page }) => {
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto("/aerie/");
    const signOut = page.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await expect(signOut).toHaveAttribute("href", "/api/logout");
    await signOut.click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByLabel("User")).toHaveValue("admin");
    await expect(page.getByLabel("Password (API token)")).toBeVisible();
  });

  test("/login is served without a session and rejects a wrong token", async ({ page, request }) => {
    const direct = await request.get("/login", { maxRedirects: 0 });
    expect(direct.status()).toBe(200);
    expect(direct.headers()["cache-control"]).toBe("no-store");
    expect(direct.headers()["x-frame-options"]).toBe("SAMEORIGIN");

    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByLabel("Password (API token)").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Login failed. Check the API token.");
    await expect(page.getByRole("link", { name: /Back to cameras/ })).toHaveAttribute("href", "/aerie/");
  });

  test("a successful login returns to a safe local next path", async ({ page }) => {
    let posted: unknown = null;
    await page.route("**/api/login", async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 200, json: { success: true } });
    });
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto(`/login?next=${encodeURIComponent("/aerie/#/events")}`);
    await page.getByLabel("Password (API token)").fill("secret-token");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/aerie\/#\/events$/);
    expect(posted).toEqual({ user: "admin", password: "secret-token" });
  });

  test("an off-site next path is ignored after login", async ({ page }) => {
    await page.route("**/api/login", (route) => route.fulfill({ status: 200, json: { success: true } }));
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    for (const next of [
      "https://evil.example/",
      "/\\evil.example/after-login",
      "//evil.example/after-login",
      "/\t/evil.example/after-login",
    ]) {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await page.getByLabel("Password (API token)").fill("secret-token");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL(/\/aerie\/$/);
    }
  });

  test("a 401 from the API redirects to /login once and keeps the next path", async ({ page }) => {
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 401, json: { message: "unauthorized" } }));
    await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok" } }));
    await page.route("**/api/cameras", (route) => route.fulfill({ status: 401, json: { message: "unauthorized" } }));
    await page.goto("/aerie/#/events");
    await expect(page).toHaveURL(/\/login\?next=%2Faerie%2F%23%2Fevents$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });
});

test.describe("theme anti-flash and interop", () => {
  test("the inline script paints dark from the system preference before the app bundle runs", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" });
    const page = await context.newPage();
    // Block the bundle so only the inline script in index.html can set the theme.
    await page.route("**/assets/*.js", (route) => route.abort());
    await page.goto("/aerie/", { waitUntil: "domcontentloaded" });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe("dark");
    expect(await page.evaluate(() => localStorage.getItem("aerie-ui-theme"))).toBeNull();
    await context.close();
  });

  test("a JSON aerie-ui-theme value is honoured", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("aerie-ui-theme", JSON.stringify({ theme: "dark", colorScheme: "blue" }));
    });
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto("/aerie/");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect(page.getByRole("button", { name: "Theme: dark. Change theme" })).toBeVisible();
  });

  test("a theme chosen in the app survives the old settings address redirecting back into it", async ({ page }) => {
    await page.route("**/api/aerie/overview", (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto("/aerie/");
    await page.getByRole("button", { name: /Change theme/ }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Dark" }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("aerie-ui-theme"))).toBe("dark");
    await page.goto("/aerie/settings");
    await expect(page).toHaveURL(/\/aerie\/#\/settings$/);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  });
});
