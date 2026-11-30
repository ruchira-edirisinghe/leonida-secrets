import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  server: {
    // The map tiles (~31,000 files) and the cached source checkouts never change while editing. Watching them keeps the
    // dev server busy and makes it slow to hand out tiles.
    watch: { ignored: ["**/public/tiles/**", "**/.cache/**", "**/data-sources/**"] },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
