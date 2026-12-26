import { defineConfig, devices } from "@playwright/test";

const PREVIEW_URL = "http://localhost:4173";
const DEV_URL = "http://localhost:5174";

const BROWSERS = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  // Service worker melayani file sebelum `page.route`; hanya test yang membutuhkannya
  // yang mengaktifkannya.
  use: { trace: "off", serviceWorkers: "block" },
  projects: [
    ...Object.entries(BROWSERS).flatMap(([name, device]) => [
      {
        // Alur pengguna, dijalankan terhadap hasil build production.
        name,
        testMatch: "*.app.spec.ts",
        use: { ...device, baseURL: PREVIEW_URL },
      },
      {
        // Kontrak infrastruktur di browser sungguhan. Memakai dev server agar modul
        // sumber dapat diimpor langsung dari halaman.
        name: `${name}-contract`,
        testMatch: "*.contract.spec.ts",
        use: { ...device, baseURL: DEV_URL },
      },
    ]),
    {
      name: "benchmark",
      testMatch: "*.bench.ts",
      use: { ...devices["Desktop Chrome"], baseURL: PREVIEW_URL },
    },
  ],
  // `--bypass-lock`: E2E tetap bisa berjalan selagi `npm run dev` aktif.
  webServer: [
    {
      command:
        "npx vite build && npm run build:cli && npm run build:server && npx vite preview --port 4173 --strictPort --bypass-lock",
      url: PREVIEW_URL,
      reuseExistingServer: false,
    },
    {
      command: "npx vite --port 5174 --strictPort --bypass-lock",
      url: DEV_URL,
      reuseExistingServer: false,
    },
  ],
});
