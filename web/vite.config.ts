import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The pages are served under /aerie/, so the assets are too.
export default defineConfig({
  base: "/aerie/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // Ant Design pages are heavy to render; keep a few workers and a little
    // more room so the suite stays stable on busy machines.
    maxWorkers: 4,
    testTimeout: 15000,
  },
});
