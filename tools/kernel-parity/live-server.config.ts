import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../vitest.config";

export default mergeConfig(base, defineConfig({
  test: { setupFiles: ["tools/kernel-parity/live-server.setup.ts"] },
}));
