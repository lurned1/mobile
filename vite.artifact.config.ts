/**
 * Builds Everwake as a claude.ai artifact: the whole game (engine, memory,
 * SQLite via WASM, API routes) runs inside the page. Claude is reached through
 * the artifact's `sample` capability and saves go to its `db` capability.
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: "src/artifact",
  base: "./",
  plugins: [react(), tailwindcss()],
  define: { "process.env": "({})" },
  resolve: {
    alias: [
      { find: /^node:fs$/, replacement: r("./src/artifact/shims/fs.ts") },
      { find: /^node:path$/, replacement: r("./src/artifact/shims/path.ts") },
      { find: /^\.\/providers\/(anthropic|openaiCompat)$/, replacement: r("./src/artifact/shims/unavailableProvider.ts") },
    ],
  },
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  build: {
    outDir: "../../dist/artifact",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
});
