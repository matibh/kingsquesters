import { defineConfig } from "vite";

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? "/kingsquesters/" : "/",
  build: {
    target: "es2022",
    assetsInlineLimit: 0
  }
});