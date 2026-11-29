import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const COMPRESSIBLE = new Set([".js", ".css", ".html", ".json", ".svg"]);

/**
 * Write `.br` and `.gz` siblings beside each text file in the build output.
 * The server (`apps/server/src/static-encoding.ts`) serves them to requests
 * that accept the encoding, so no compression work happens per request.
 */
function precompress(): Plugin {
  let outDir = "dist";
  return {
    name: "b5-precompress",
    apply: "build",
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    async closeBundle() {
      const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
      const files = entries.filter(entry => entry.isFile() && COMPRESSIBLE.has(extname(entry.name)))
        .map(entry => join(entry.parentPath, entry.name));
      await Promise.all(files.map(async file => {
        const source = await readFile(file);
        // Tiny files gain nothing once headers are counted.
        if (source.length < 1024) return;
        const [br, gz] = await Promise.all([
          brotli(source, { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: source.length } }),
          gzipAsync(source, { level: 9 }),
        ]);
        if (br.length < source.length) await writeFile(`${file}.br`, br);
        if (gz.length < source.length) await writeFile(`${file}.gz`, gz);
      }));
    },
  };
}

export default defineConfig({
  plugins: [precompress()],
  // Pixi init + catalog bootstrap use top-level await; default legacy targets reject TLA.
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        // Shader registrations share one dependency-free store. Keep them together
        // instead of preloading hundreds of tiny shader chunks on a cold table.
        manualChunks(id) {
          const path = id.replace(/\\/g, "/");
          if (path.includes("/@babylonjs/core/Shaders/") || path.includes("/@babylonjs/core/ShadersWGSL/") || path.endsWith("/@babylonjs/core/Engines/shaderStore.js")) return "babylon-shaders";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/auth": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/admin/decks": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/replays": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/session": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/health": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/sources": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/catalog": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/practice": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/lab": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/assets": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/ws": { target: "ws://127.0.0.1:8787", changeOrigin: false, ws: true },
    },
  },
});
