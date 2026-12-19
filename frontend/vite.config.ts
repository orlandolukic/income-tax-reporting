import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // Listen on every network interface, so other PCs on the local network can open the app at
    // http://<this PC's IP>:5173 (user, 2026-12-15). The backend stays on localhost: the browser
    // reaches it only through the proxy below.
    host: true,
    // Forward API calls to the FastAPI backend during development.
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
});
