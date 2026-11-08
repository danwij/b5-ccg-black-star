import { defineConfig } from "vite";

export default defineConfig({
  // Pixi init + catalog bootstrap use top-level await; default legacy targets reject TLA.
  build: {
    target: "es2022",
  },
  server: {
    port: 5173,
    proxy: {
      "/auth": "http://127.0.0.1:8787",
      "/replays": "http://127.0.0.1:8787",
      "/session": "http://127.0.0.1:8787",
      "/health": "http://127.0.0.1:8787",
      "/catalog": "http://127.0.0.1:8787",
      "/practice": "http://127.0.0.1:8787",
      "/lab": "http://127.0.0.1:8787",
      "/assets": "http://127.0.0.1:8787",
      "/ws": { target: "ws://127.0.0.1:8787", ws: true },
    },
  },
});
