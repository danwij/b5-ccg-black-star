import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      "/session": "http://127.0.0.1:8787",
      "/health": "http://127.0.0.1:8787",
      "/catalog": "http://127.0.0.1:8787",
      "/assets": "http://127.0.0.1:8787",
      "/ws": { target: "ws://127.0.0.1:8787", ws: true },
    },
  },
});
