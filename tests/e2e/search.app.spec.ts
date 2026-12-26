import { expect, type Page } from "@playwright/test";
import {
  addTasks,
  breakSaving,
  createNote,
  createProject,
  expectSaved,
  headingOf,
  openTasks,
  overflowOf,
  panelOf,
  titleOf,
  expectToast,
  pressSearchShortcut,
  test,
} from "./support";

const paletteOf = (page: Page) =>
  page.getByRole("dialog", { name: "Cari dan jalankan perintah" });
const fieldOf = (page: Page) => paletteOf(page).getByRole("combobox");
const activeOption = (page: Page) =>
  paletteOf(page).getByRole("option", { selected: true });
const resultsOf = (page: Page) => page.getByRole("main").getByRole("listitem");

async function openPalette(page: Page) {
  await pressSearchShortcut(page);
  await expect(fieldOf(page)).toBeFocused();
}

/** Catatan "Rapat dapur", tugas "Susun anggaran", dan project "Renovasi anggaran". */
async function createData(page: Page) {
  await createNote(page, "Rapat dapur");
  await page.keyboard.type("Rincian anggaran keramik dilaporkan besok");
  await expectSaved(page);
  await openTasks(page);
  await addTasks(page, ["Susun anggaran"]);
  await createProject(page, "Renovasi anggaran");
}

test("pencarian menemukan catatan, tugas, dan project, lalu membukanya", async ({
  page,
}) => {
  await createData(page);
  await page.goto("/#/search?q=anggar");
  await expect(resultsOf(page)).toHaveCount(3);
  await expect(resultsOf(page).locator("mark")).toHaveText([
    "anggar",
    "anggar",
    "anggar",
  ]);

  // Alamatnya bertahan saat halaman dimuat ulang dan index dibangun dari nol.
  await page.reload();
  await expect(resultsOf(page)).toHaveCount(3);

  await page.getByRole("button", { name: "Catatan 1" }).click();
  await expect(resultsOf(page)).toHaveCount(1);
  await expect(page).toHaveURL(/type=note/);
  await resultsOf(page).getByRole("link", { name: "Rapat dapur" }).click();
  await expect(titleOf(page)).toHaveValue("Rapat dapur");

  await page.goBack();
  await expect(page.getByRole("searchbox")).toHaveValue("anggar");
  await page.getByRole("button", { name: "Tugas 1" }).click();
  await page.getByRole("button", { name: "Susun anggaran" }).click();
  await expect(panelOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Susun anggaran" })).toBeFocused();
});

test("hasil mengikuti perubahan, termasuk dari tab lain", async ({ page, context }) => {
  await createData(page);
  const other = await context.newPage();
  await other.goto("/#/search?q=keramik");
  await expect(resultsOf(other)).toHaveCount(1);

  await openTasks(page);
  await addTasks(page, ["Pilih keramik"]);
  await expect(resultsOf(other)).toHaveCount(2);

  await other.getByRole("button", { name: "Pilih keramik" }).click();
  await panelOf(other).getByRole("textbox", { name: "Judul" }).fill("Pilih cat");
  await other.keyboard.press("Escape");
  await expect(panelOf(other)).toBeHidden();
  await expect(resultsOf(other)).toHaveCount(1);
  await expect(resultsOf(other)).toContainText("Rapat dapur");
});

test("halaman pencarian menjelaskan bila tidak ada hasil", async ({ page }) => {
  await page.goto("/#/search");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("zebra");
  await expect(page.getByText("Tidak ada hasil untuk “zebra”")).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Tidak ada hasil");
  await expect(page).toHaveURL(/q=zebra$/);
});

test("palet membuka catatan, tugas, project, dan halaman dari keyboard", async ({
  page,
}) => {
  await createData(page);

  await openPalette(page);
  await page.keyboard.type("dapur");
  await expect(activeOption(page)).toContainText("Rapat dapur");
  await page.keyboard.press("Enter");
  await expect(titleOf(page)).toHaveValue("Rapat dapur");

  await openPalette(page);
  await page.keyboard.type("susun");
  await expect(activeOption(page)).toContainText("Susun anggaran");
  await page.keyboard.press("Enter");
  await expect(panelOf(page)).toBeVisible();
  // Pintasan tidak menumpuk palet di atas dialog lain.
  await pressSearchShortcut(page);
  await expect(paletteOf(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(panelOf(page)).toBeHidden();

  await openPalette(page);
  await page.keyboard.type("renovasi");
  await expect(activeOption(page)).toContainText("Renovasi anggaran");
  await page.keyboard.press("Enter");
  await expect(headingOf(page)).toHaveText("Renovasi anggaran");

  // Nama Inggrisnya, yang juga dipakai di alamat halaman, tetap menemukan halamannya.
  await openPalette(page);
  await page.keyboard.type("settings");
  await expect(activeOption(page)).toHaveText("Buka Pengaturan");
  await page.keyboard.press("Escape");

  await openPalette(page);
  await page.keyboard.type("pengaturan");
  await expect(activeOption(page)).toHaveText("Buka Pengaturan");
  await page.keyboard.press("Enter");
  await expect(headingOf(page)).toHaveText("Pengaturan");
  await expect(headingOf(page)).toBeFocused();
});

test("palet membuat tugas, catatan, dan project dari teks yang diketik", async ({
  page,
}) => {
  await page.goto("/#/settings");
  await expect(headingOf(page)).toHaveText("Pengaturan");

  // Enter langsung setelah mengetik berlaku untuk teks yang baru saja diketik.
  await openPalette(page);
  await page.keyboard.type("Beli semen");
  await page.keyboard.press("Enter");
  await expect(panelOf(page).getByRole("textbox", { name: "Judul" })).toHaveValue(
    "Beli semen",
  );
  await page.keyboard.press("Escape");
  await expect(panelOf(page)).toBeHidden();

  await openPalette(page);
  await page.keyboard.type("Daftar tukang");
  await expect(activeOption(page)).toHaveText("Buat tugas: Daftar tukang");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(titleOf(page)).toHaveValue("Daftar tukang");

  await openPalette(page);
  await page.keyboard.type("Taman");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Nama" })).toHaveValue("Taman");
  await page.keyboard.press("Enter");
  await expect(headingOf(page)).toHaveText("Taman");

  // Semuanya langsung dapat dicari.
  await openPalette(page);
  await page.keyboard.type("semen");
  await expect(activeOption(page)).toContainText("Beli semen");
});

test("perintah tanpa teks meminta judul tugas lebih dulu", async ({ page }) => {
  await page.goto("/#/notes");
  await page.getByRole("button", { name: "Cari", exact: true }).click();
  await expect(activeOption(page)).toHaveText("Buat tugas");
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Tugas baru" });
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Isi judul tugas.")).toBeVisible();
  await page.keyboard.type("Ukur lemari");
  await page.keyboard.press("Enter");
  await expect(panelOf(page).getByRole("textbox", { name: "Judul" })).toHaveValue(
    "Ukur lemari",
  );
});

test("palet menutup dengan Escape, tombol, dan klik di luar", async ({ page }) => {
  await page.goto("/#/notes");
  const trigger = page.getByRole("button", { name: "Cari", exact: true });

  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(paletteOf(page)).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.keyboard.press("Tab");
  await expect(paletteOf(page).getByRole("button", { name: "Tutup" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(paletteOf(page)).toBeHidden();

  await trigger.click();
  await page.mouse.click(5, 5);
  await expect(paletteOf(page)).toBeHidden();
});

test("semua hasil dibuka dari palet bila jumlahnya lebih banyak", async ({ page }) => {
  await openTasks(page);
  await addTasks(
    page,
    Array.from({ length: 9 }, (_, index) => `Cat dinding ${index + 1}`),
  );
  await openPalette(page);
  await page.keyboard.type("dinding");
  await paletteOf(page).getByRole("option", { name: "Lihat semua 9 hasil" }).click();
  await expect(headingOf(page)).toHaveText("Cari");
  await expect(resultsOf(page)).toHaveCount(9);
});

test("kegagalan membuat dari palet dilaporkan", async ({ page }) => {
  await page.goto("/#/notes");
  await expect(headingOf(page)).toHaveText("Catatan");
  await breakSaving(page, "tasks");
  await openPalette(page);
  await page.keyboard.type("Beli semen");
  await page.keyboard.press("Enter");
  await expectToast(page, /Penyimpanan di perangkat ini gagal/);
});

test("teks yang sedang disusun IME tidak menjalankan perintah", async ({ page }) => {
  await page.goto("/#/notes");
  await expect(headingOf(page)).toHaveText("Catatan");
  await openPalette(page);
  await fieldOf(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(paletteOf(page)).toBeVisible();
  await expect(activeOption(page)).toHaveText("Buat tugas");
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("pencarian dan palet dapat dipakai tanpa meluber", async ({ page }) => {
    await createNote(page, "Judul panjang ".repeat(6).trim());
    await expectSaved(page);
    await page.getByRole("button", { name: "Cari", exact: true }).tap();
    await page.keyboard.type("panjang");
    await expect(activeOption(page)).toContainText("Judul panjang");
    expect(await overflowOf(page)).toBe(0);
    await page.keyboard.press("Escape");

    await page.goto("/#/search?q=panjang");
    await expect(resultsOf(page)).toHaveCount(1);
    expect(await overflowOf(page)).toBe(0);
  });
});
