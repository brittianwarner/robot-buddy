import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import path from "node:path";

export default defineConfig({
  plugins: [svelte()],
  base: "/lab/",
  resolve: {
    alias: {
      "@rivetkit/svelte": path.resolve(
        import.meta.dirname,
        "vendor/rivetkit-svelte/src/lib/index.ts",
      ),
      "esm-env": path.resolve(import.meta.dirname, "src/lib/esm-env-browser.ts"),
      "fast-deep-equal": path.resolve(import.meta.dirname, "src/lib/fast-deep-equal.ts"),
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "../server/src/lab"),
    emptyOutDir: false,
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: path.resolve(import.meta.dirname, "src/main.ts"),
      output: {
        format: "es",
        codeSplitting: false,
        entryFileNames: "app.js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith(".css"))) {
            return "style.css";
          }
          return "assets/[name][extname]";
        },
      },
    },
  },
  server: {
    proxy: {
      "/lab/api": "http://127.0.0.1:18080",
      "/lab/pip.glb": "http://127.0.0.1:18080",
      "/lab/voice.js": "http://127.0.0.1:18080",
      "/v1": "http://127.0.0.1:18080",
    },
  },
});
