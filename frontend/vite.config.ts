import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative paths so the build runs from any folder (claude.ai artifact, static host, file share).
export default defineConfig({
  base: "./",
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
