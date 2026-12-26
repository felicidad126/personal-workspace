import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type UserConfig } from "vite";

const pathTo = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** CLI yang dijalankan Node. Paket npm dibaca dari node_modules, tidak ikut dibundel. */
const PROGRAM: UserConfig["build"] = {
  ssr: pathTo("./cli/src/main.ts"),
  emptyOutDir: false,
  rolldownOptions: {
    output: { entryFileNames: "main.js", banner: "#!/usr/bin/env node" },
  },
};

/** Mesin yang disuntikkan ke halaman aplikasi, jadi harus berupa satu skrip utuh. */
const ENGINE: UserConfig["build"] = {
  lib: {
    entry: pathTo("./cli/src/engine/browser.ts"),
    formats: ["iife"],
    name: "engine",
    fileName: () => "engine.js",
  },
  // FlexSearch menyebut `import.meta` di bagian yang tidak dipakai di sini.
  rolldownOptions: { transform: { define: { "import.meta": "{}" } } },
};

/** `npm link` hanya mengatur izin ini sekali, dan setiap build membuat file baru. */
const makeExecutable: Plugin = {
  name: "make-executable",
  writeBundle: () => {
    chmodSync(pathTo("./dist-cli/main.js"), 0o755);
  },
};

export default defineConfig(({ mode }) => ({
  publicDir: false,
  plugins: mode === "engine" ? [] : [makeExecutable],
  resolve: { alias: { "@": pathTo("./src") } },
  build: {
    outDir: "dist-cli",
    target: mode === "engine" ? "chrome120" : "node22",
    ...(mode === "engine" ? ENGINE : PROGRAM),
  },
}));
