import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Engine case files and their gates. `@b5/*` resolves to this checkout's own sources, so a
// worktree tests its own engine rather than the main checkout behind node_modules.
const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/\\/g, "/").replace(/\/$/, "");

export default defineConfig({
  root,
  resolve: { alias: [{ find: /^@b5\/([^/]+)$/, replacement: `${root}/packages/$1/src/index.ts` }] },
  test: {
    include: ["tools/cases/*.test.ts", "packages/**/*.test.ts"],
    // B5_KERNEL_SHADOW runs the Rust shadow harness against this checkout's TypeScript (docs/kernel-shadow-harness.md).
    setupFiles: [...(process.env.CASES_CAPTURE_OUT ? ["tools/cases/capture.setup.ts"] : []), ...(process.env.B5_KERNEL_SHADOW ? ["tools/kernel-parity/shadow.setup.ts"] : [])],
    testTimeout: 600_000,
    pool: "forks",
    server: { deps: { external: ["node:sqlite"] } },
  },
  ssr: { external: ["node:sqlite"] },
  optimizeDeps: { exclude: ["node:sqlite"] },
});
