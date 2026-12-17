import { defineConfig } from "vitest/config";

// Library mode: one JavaScript file that Home Assistant loads as a dashboard resource.
export default defineConfig({
  build: {
    lib: {
      entry: "src/main.ts",
      formats: ["es"],
      fileName: () => "universal-scheduler-card.js",
    },
    target: "es2022",
    minify: true,
    sourcemap: false,
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.ts"],
  },
});
