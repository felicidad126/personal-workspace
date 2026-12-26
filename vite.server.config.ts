import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const pathTo = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Server yang dijalankan Node. Aplikasinya dibangun ke `dist-server/app`. */
export default defineConfig({
  publicDir: false,
  resolve: { alias: { "@": pathTo("./src") } },
  build: {
    outDir: "dist-server",
    emptyOutDir: false,
    target: "node22",
    ssr: pathTo("./server/src/main.ts"),
    rolldownOptions: { output: { entryFileNames: "main.js" } },
  },
});
