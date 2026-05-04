import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

// The repository root, where docker-compose.e2e.yml lives.
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// End-to-end tests run the whole app in Docker: the Go API serves the built
// React UI at /aerie/ on http://localhost:5080.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5080",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Builds and starts the container, then waits for the API's health check.
  // `up -d` returns as soon as the container starts and Playwright treats an
  // exited command as a failed server, so the last command keeps the process
  // alive until Playwright stops it.
  webServer: {
    command: "docker compose -f docker-compose.e2e.yml up -d --build && exec tail -f /dev/null",
    url: "http://localhost:5080/api/health",
    cwd: repoRoot,
    reuseExistingServer: true,
    timeout: 180_000,
  },
  // Stops the container once every test has run.
  globalTeardown: "./e2e/global-teardown.ts",
});
