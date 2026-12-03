import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // VEYORA_API: where `pnpm --filter be dev` listens, if not on :3000.
      "/api": { target: process.env.VEYORA_API ?? "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") },
    },
  },
});
