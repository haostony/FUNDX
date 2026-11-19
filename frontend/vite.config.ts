import { defineConfig } from "vite";

export default defineConfig({
  server: { proxy: { "/api": process.env.API_PROXY_URL || "http://127.0.0.1:3000", "/health": process.env.API_PROXY_URL || "http://127.0.0.1:3000" } },
});
