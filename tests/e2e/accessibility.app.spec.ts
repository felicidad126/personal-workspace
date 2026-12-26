import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { docmostFiles, zipOf } from "../docmost-export";
import { expectAccessible } from "./audit";
import {
  chooseFromMenu,
  editorOf,
  headingOf,
  openTaskPanel,
  pressSearchShortcut,
  pressTab,
  test,
  titleOf,
} from "./support";

/** ID di dalam tests/fixtures/backup-v2.zip. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOTE_WITH_FILES = id(3);
const NOTE_WITH_ALL_BLOCKS = id(21);
const NOTE_WITHIN = id(40);
const PROJECT = id(2);
const DATABASE = id(30);

const PAGES = [
  ["/", "Dasbor"],
  ["/notes", "Catatan"],
  [`/notes/${NOTE_WITH_FILES}`, undefined],
  [`/notes/${NOTE_WITH_ALL_BLOCKS}`, undefined],
  [`/notes/${NOTE_WITHIN}`, undefined],
  ["/tasks", "Tugas"],
  ["/projects", "Project"],
  [`/projects/${PROJECT}`, "Renovasi"],
  ["/databases", "Database"],
  [`/databases/${DATABASE}`, "Semua tipe"],
  ["/search?q=cat", "Cari"],
  ["/settings", "Pengaturan"],
  ["/tidak-ada", "Halaman tidak ditemukan"],
] as const;

async function openPage(page: Page, [path, heading]: (typeof PAGES)[number]) {
  await page.goto(`/#${path}`);
  // Halaman sebelumnya bisa masih tampil, dan catatan dapat memuat judul tingkat satu.
  if (heading) await expect(headingOf(page).first()).toHaveText(heading);
  else await expect(editorOf(page)).toBeVisible();
}

/** Mengisi profil kosong dengan contoh yang memuat semua bentuk data. */
async function restoreExample(page: Page): Promise<void> {
  await page.goto("/#/settings");
  await page
    .locator('[data-section="backup"] input[type=file]')
    .setInputFiles(join(import.meta.dirname, "../fixtures/backup-v2.zip"));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Pulihkan data" }).click();
  await dialog.getByRole("button", { name: "Selesai" }).click();
  await expect(dialog).toBeHidden();
}

for (const [device, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["ponsel", { width: 360, height: 740 }],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${device}, tema ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test("semua halaman lolos audit", async ({ page }) => {
        await openPage(page, PAGES[0]);
        await expectAccessible(page, "kosong");
        await restoreExample(page);
        for (const target of PAGES) {
          await openPage(page, target);
          await expectAccessible(page, target[0]);
        }
      });

      test("semua dialog, panel, dan menu lolos audit", async ({ page }) => {
        await restoreExample(page);
        const dialog = page.getByRole("dialog");
        const check = async (state: string) => {
          await expect(dialog).toBeVisible();
          await expectAccessible(page, state);
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
        };

        await pressSearchShortcut(page);
        await check("palet perintah");
        if (device === "ponsel") {
          await page.getByRole("button", { name: "Buka menu" }).click();
          await check("menu utama");
        }

        await page.goto("/#/tasks");
        await chooseFromMenu(page, "Tindakan untuk Beli cat", "Detail…");
        await check("panel tugas");
        await page.getByRole("button", { name: "Tindakan untuk Beli cat" }).click();
        await expect(page.getByRole("menu")).toBeVisible();
        await expectAccessible(page, "menu tugas");
        await page.keyboard.press("Escape");
        await chooseFromMenu(page, "Tindakan untuk Beli cat", "Hapus…");
        await check("konfirmasi hapus");

        await page.goto(`/#/notes/${NOTE_WITHIN}`);
        await editorOf(page).getByRole("button", { name: "Isi Rincian ukuran" }).click();
        await expectAccessible(page, "blok lipat terbuka");
        await editorOf(page).locator("> p").click();
        await page.keyboard.type("/");
        await expect(page.getByRole("listbox", { name: "Bentuk blok" })).toBeVisible();
        await expectAccessible(page, "menu garis miring");
        await page.keyboard.press("Backspace");
        await page.getByRole("button", { name: "Blok", exact: true }).click();
        await expect(page.getByRole("menuitem", { name: "Naikkan blok" })).toBeVisible();
        await expectAccessible(page, "menu blok");
        await page.keyboard.press("Escape");
        await chooseFromMenu(page, "Tindakan untuk catatan ini", "Pindahkan ke…");
        await check("pemilih halaman");

        await page.goto("/#/notes");
        await page.getByLabel("File untuk diimpor").setInputFiles({
          name: "ekspor.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(zipOf(docmostFiles())),
        });
        await check("hasil impor");
        // Menutup laporannya membuka halaman yang diimpor.
        await expect(titleOf(page)).toHaveValue("ekspor");

        await page.goto("/#/projects");
        await page.getByRole("button", { name: "Project baru" }).click();
        await page.getByRole("button", { name: "Buat project" }).click();
        await check("form project dengan kesalahan");

        await page.goto(`/#/databases/${DATABASE}`);
        for (const button of ["Tambah kolom", "Filter", "Urutkan", "Atur kolom"]) {
          await page.getByRole("button", { name: button }).click();
          await check(button);
        }
      });
    });
  }
}

test("setiap halaman dapat dijelajahi dengan Tab, dan fokusnya selalu terlihat", async ({
  page,
  context,
}) => {
  // Ratusan kali Tab di belasan halaman.
  test.slow();
  await restoreExample(page);
  // Cadangan contohnya dibuat dengan sidebar tersembunyi.
  await page.getByRole("button", { name: "Tampilkan sidebar" }).click();
  await expect(page.getByRole("button", { name: "Sembunyikan sidebar" })).toBeVisible();
  for (const target of PAGES) {
    // Di tab yang sama, Tab melanjutkan dari tempat fokus di halaman sebelumnya.
    const tab = await context.newPage();
    await openPage(tab, target);
    const visited = new Set<string>();
    const problems: string[] = [];
    for (let step = 0; step < 120; step += 1) {
      await pressTab(tab);
      const focused = await tab.evaluate(describeFocus);
      if (!focused || visited.has(focused.key)) break;
      visited.add(focused.key);
      if (focused.problem) problems.push(`${focused.problem}: ${focused.html}`);
    }
    expect.soft(problems, target[0]).toEqual([]);
    expect.soft(visited.size, target[0]).toBeGreaterThan(5);
    await tab.close();
  }
});

/** Dijalankan di halaman: elemen yang difokuskan, dan masalahnya bagi pengguna keyboard. */
function describeFocus(): { key: string; html: string; problem?: string } | undefined {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || element === document.body) return undefined;
  const known = window as unknown as { focusKeys?: WeakMap<Element, string> };
  known.focusKeys ??= new WeakMap();
  const isNew = !known.focusKeys.has(element);
  const key = known.focusKeys.get(element) ?? crypto.randomUUID();
  known.focusKeys.set(element, key);
  const html = element.outerHTML.slice(0, 160);
  if (!isNew) return { key, html };

  const { left, top, width, height } = element.getBoundingClientRect();
  const x = Math.min(Math.max(left + width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(top + Math.min(height / 2, 20), 0), innerHeight - 1);
  const hit = document.elementFromPoint(x, y);
  // Label yang membungkus kotak centang ikut dihitung sebagai bagian dari kotaknya.
  const isExposed =
    element.contains(hit) || (hit?.contains(element) && hit.closest("label, li, td, th"));

  const isTextEditor = element.isContentEditable || element.matches("textarea, input");
  const indicators = [element, element.parentElement, element.closest("label, form")].map(
    (part) => {
      if (!part) return false;
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(part);
      const hasOutline = outlineStyle !== "none" && parseFloat(outlineWidth) >= 1;
      return hasOutline || boxShadow !== "none";
    },
  );
  let problem: string | undefined;
  if (!element.checkVisibility() || width === 0) problem = "tidak terlihat";
  else if (!isExposed) problem = "tertutup elemen lain";
  // Di isian teks, kursor yang berkedip sudah menunjukkan fokusnya.
  else if (!isTextEditor && !indicators.includes(true)) problem = "tanpa penanda fokus";
  return { key, html, ...(problem && { problem }) };
}

test("panel tugas mengembalikan fokus ke tempat asalnya", async ({ page }) => {
  await restoreExample(page);
  await page.goto("/#/tasks");
  await openTaskPanel(page, "Beli cat");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Detail Beli cat" })).toBeFocused();
});
