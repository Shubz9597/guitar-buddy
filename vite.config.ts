import { alphaTab } from "@coderline/alphatab-vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative asset paths let the same build run from a static host and from
  // Electron's file:// origin.
  base: "./",
  // alphaTab needs its plugin to bundle its worker and audio worklet; fonts and sounds are imported in tabs/engine.ts.
  plugins: [react(), alphaTab({ assetOutputDir: false })],
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts"], testTimeout: 60000 },
});
