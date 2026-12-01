import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  base: "/app/",
  plugins: [svelte()],
  build: { target: "es2020", sourcemap: false },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
