import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../vitest.config";

// npx vitest run --config tools/kernel-parity/surface-parity.config.ts <test files>
export default mergeConfig(base, defineConfig({
  test: { root: ".", setupFiles: ["tools/kernel-parity/surface-parity.setup.ts"], testTimeout: 600_000 },
}));
