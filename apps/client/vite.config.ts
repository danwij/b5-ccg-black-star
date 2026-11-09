import { defineConfig } from "vite";

export default defineConfig({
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
