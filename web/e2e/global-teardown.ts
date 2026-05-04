// Stops the Docker container the end-to-end tests ran against.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export default function globalTeardown() {
  execFileSync("docker", ["compose", "-f", "docker-compose.e2e.yml", "down"], {
    // This file is web/e2e/global-teardown.ts; the compose file is at the root.
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    stdio: "inherit",
  });
}
