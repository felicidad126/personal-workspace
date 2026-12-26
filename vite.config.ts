import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** Sama dengan `--color-bg` tema terang di styles/tokens.css. */
const BACKGROUND = "#f6f8f8";

/**
 * Semua kode dan gaya berasal dari hasil build, dan halaman ini tidak dapat menghubungi
 * siapa pun kecuali server yang menyajikannya, bila dibangun untuk itu. Jadi seandainya ada
 * celah, isi catatan tidak dapat menjalankan skrip atau mengirim data keluar.
 * Lihat docs/ARCHITECTURE.md §7.7.
 */
const CONTENT_SECURITY_POLICY = {
  "default-src": "'none'",
  "script-src": "'self'",
  "style-src": "'self'",
  // Posisi toolbar mengambang dan lebar kolom ditulis lewat atribut `style`.
  "style-src-attr": "'unsafe-inline'",
  "img-src": "'self' blob:",
  "manifest-src": "'self'",
  "worker-src": "'self'",
  "base-uri": "'none'",
  "form-action": "'none'",
};

/** Aplikasi yang disajikan `server/` menyimpan datanya di sana juga. */
const SERVER_DESCRIPTION =
  "Catatan, tugas, project, dan database pribadi yang tersimpan di server sendiri.";
const DEVICE_DESCRIPTION =
  "Catatan, tugas, project, dan database pribadi yang tersimpan di perangkat ini.";

/** Dev server menyisipkan skrip dan gaya sendiri, jadi kebijakannya hanya untuk build. */
function contentSecurityPolicy(isServer: boolean): Plugin {
  return {
    name: "content-security-policy",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html) => {
        const inline = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(
          ([, code = ""]) =>
            `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
        );
        const policy = {
          ...CONTENT_SECURITY_POLICY,
          // Hanya server yang menyajikan halaman ini.
          ...(isServer && { "connect-src": "'self'" }),
        };
        const content = Object.entries(policy)
          .map(([name, value]) =>
            [name, value, ...(name === "script-src" ? inline : [])].join(" "),
          )
          .join("; ");
        // Berlaku hanya untuk isi sesudahnya, jadi harus mendahului semua skrip.
        return html
          .replace(DEVICE_DESCRIPTION, isServer ? SERVER_DESCRIPTION : "$&")
          .replace(
            '<meta charset="UTF-8" />',
            `$&\n    <meta http-equiv="Content-Security-Policy" content="${content}" />`,
          );
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  // Path relatif agar build dapat dipasang di subfolder static hosting mana pun.
  base: "./",
  build: { outDir: mode === "server" ? "dist-server/app" : "dist" },
  // FlexSearch memakai `import.meta`, yang tidak ada di format bawaan worker.
  worker: { format: "es" },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  plugins: [
    contentSecurityPolicy(mode === "server"),
    VitePWA({
      // Versi baru menunggu persetujuan pengguna; lihat infrastructure/pwa/app-service-worker.ts.
      registerType: "prompt",
      injectRegister: false,
      // Sudah tercakup oleh `globPatterns`.
      includeManifestIcons: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Tab pada kunjungan pertama ikut dilayani, termasuk bagian yang dimuat belakangan.
        clientsClaim: true,
      },
      manifest: {
        name: "Personal Workspace",
        short_name: "Workspace",
        description: mode === "server" ? SERVER_DESCRIPTION : DEVICE_DESCRIPTION,
        lang: "id",
        display: "standalone",
        theme_color: BACKGROUND,
        background_color: BACKGROUND,
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
          { src: "favicon.svg", sizes: "any", type: "image/svg+xml" },
        ],
      },
    }),
  ],
}));
