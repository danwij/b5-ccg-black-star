import { defineConfig } from "vitest/config";
import { ShadowSequencer } from "./tools/kernel-parity/shadow-sequencer";

// The Rust shadow differential harness runs only when asked for (docs/kernel-shadow-harness.md).
const shadow = process.env.B5_KERNEL_SHADOW ? ["tools/kernel-parity/shadow.setup.ts"] : [];

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "tools/**/*.test.ts"],
    testTimeout: shadow.length ? 600000 : 30000,
    setupFiles: shadow,
    // Shadow runs start the files that took longest first (tools/kernel-parity/shadow-sequencer.ts).
    ...(shadow.length ? { sequence: { sequencer: ShadowSequencer } } : {}),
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
