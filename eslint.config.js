import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const LAYERS = [
  { type: "app", pattern: "src/app" },
  { type: "core", pattern: "src/core" },
  { type: "shared", pattern: "src/shared" },
  { type: "styles", pattern: "src/styles" },
  { type: "infrastructure", pattern: "src/infrastructure" },
  { type: "components", pattern: "src/modules/*/components", capture: ["module"] },
  { type: "services", pattern: "src/modules/*/services", capture: ["module"] },
  { type: "model", pattern: "src/modules/*/model", capture: ["module"] },
  // Hanya `index.ts` modul yang jatuh ke tipe ini; sisanya masuk tiga tipe di atas.
  { type: "module-api", pattern: "src/modules/*", capture: ["module"] },
].map((layer) => ({ ...layer, partialMatch: false }));

const from = (type) => ({ element: { type } });
const to = (...types) => ({ to: { element: { type: types } } });
const toOwn = (...types) => ({
  to: {
    element: { type: types, captured: { module: "{{ from.element.captured.module }}" } },
  },
});

/** Aturan arah dependency dari docs/ARCHITECTURE.md §2. Yang tidak terdaftar ditolak. */
const LAYER_POLICIES = [
  {
    from: from("app"),
    allow: to("app", "core", "shared", "styles", "infrastructure", "module-api", "model"),
  },
  { from: from("core"), allow: to("core") },
  { from: from("shared"), allow: to("shared", "core") },
  { from: from("infrastructure"), allow: to("infrastructure", "core", "model") },
  { from: from("model"), allow: to("core") },
  { from: from("model"), allow: toOwn("model") },
  { from: from("services"), allow: to("core", "module-api") },
  { from: from("services"), allow: toOwn("services", "model") },
  { from: from("components"), allow: to("core", "shared", "module-api") },
  { from: from("components"), allow: toOwn("components", "services", "model") },
  { from: from("module-api"), allow: toOwn("components", "services", "model") },
];

const NO_IDB = {
  group: ["idb", "idb/*"],
  message: "IndexedDB hanya boleh diakses dari src/infrastructure.",
};
const NO_ZOD = {
  group: ["zod", "zod/*"],
  message: "Impor `z` dari @/core/validation, agar tetap berjalan di bawah CSP.",
};
const NO_LIT = {
  group: ["lit-html", "lit-html/*"],
  message: "Rendering hanya boleh berada di components, shared, dan app.",
};

const NO_CLI = {
  group: ["**/cli/src/**", "**/server/src/**"],
  message: "Aplikasi tidak boleh bergantung pada CLI maupun server.",
};
const NO_COMPONENTS = {
  group: ["@/modules/*/components/**", "**/src/modules/*/components/**"],
  message: "CLI dan server memakai service, bukan tampilan.",
};

export default defineConfig(
  globalIgnores(["dist", "dist-cli", "dist-server", "test-results", "playwright-report"]),
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["*.config.ts"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["src/**/*.ts"],
    plugins: { boundaries },
    settings: {
      "boundaries/elements": LAYERS,
      "import/resolver": { typescript: { project: "tsconfig.json" } },
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        { default: "disallow", policies: LAYER_POLICIES },
      ],
      "no-restricted-imports": ["error", { patterns: [NO_IDB, NO_ZOD, NO_CLI] }],
    },
  },
  {
    files: ["cli/**/*.ts", "server/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [NO_IDB, NO_ZOD, NO_LIT, NO_COMPONENTS] },
      ],
    },
  },
  {
    files: ["src/infrastructure/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [NO_LIT, NO_ZOD, NO_CLI] }] },
  },
  {
    files: ["src/core/**/*.ts", "src/modules/*/{model,services}/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [NO_IDB, NO_LIT, NO_ZOD, NO_CLI] }],
      "no-restricted-globals": ["error", "document", "window", "indexedDB"],
    },
  },
  {
    files: ["src/core/validation/index.ts"],
    rules: { "no-restricted-imports": "off" },
  },
);
