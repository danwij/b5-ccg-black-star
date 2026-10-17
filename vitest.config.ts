import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "tools/**/*.test.ts"],
    testTimeout: 30000,
    pool: "forks",
    server: {
      deps: {
        external: ["node:sqlite"],
      },
    },
  },
  ssr: {
    external: ["node:sqlite"],
  },
  optimizeDeps: {
    exclude: ["node:sqlite"],
  },
});
