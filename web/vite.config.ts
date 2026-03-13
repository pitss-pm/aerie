import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The pages are served under /aerie/, so the assets are too.
export default defineConfig({
  base: "/aerie/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
});
