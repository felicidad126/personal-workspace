import { expect, type Page } from "@playwright/test";
import {
  addTasks,
  breakSaving,
  checkboxOf,
  chooseFromMenu,
  createNote,
  createProject,
  expectSaved,
  headingOf,
  openTaskPanel,
  openTasks,
  overflowOf,
  panelOf,
  readStore,
  restoreSaving,
  titleOf,
  expectToast,
  test,
} from "./support";

const NOW = new Date("2026-12-24T09:00:00");

const captureOf = (page: Page) => page.getByRole("textbox", { name: "Tangkap cepat" });
const sectionOf = (page: Page, name: string) => page.getByRole("region", { name });
const statusOf = (page: Page) => page.locator(".capture-result").getByRole("status");

async function openDashboard(page: Page) {
  await page.goto("/#/");
  await expect(headingOf(page)).toHaveText("Dashboard");
}

/** Menangkap tugas di Dashboard lalu mengisi tenggatnya dari panel. */
async function captureTask(page: Page, title: string, dueDate: string) {
  await captureOf(page).fill(title);
  await captureOf(page).press("Enter");
  await expect(statusOf(page)).toHaveText(`Tugas “${title}” ditambahkan.`);
  await page.getByRole("button", { name: "Isi tenggat" }).click();
  await panelOf(page).getByLabel("Tenggat").fill(dueDate);
  await page.keyboard.press("Escape");
  await expect(panelOf(page)).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: NOW });
});

test("tugas dikelompokkan menurut tenggat dan hilang setelah dicentang", async ({
  page,
}) => {
  await openDashboard(page);
  await expect(page.getByText("Kamis, 24 Desember 2026")).toBeVisible();
  await expect(page.getByText("Belum ada yang dirangkum")).toBeVisible();

  await captureTask(page, "Bayar listrik", "2026-12-22");
  await captureTask(page, "Telepon tukang", "2026-12-24");
  await captureTask(page, "Servis motor", "2026-12-31");
  await captureTask(page, "Ganti oli", "2027-01-01");

  await expect(sectionOf(page, "Terlambat").getByRole("listitem")).toHaveCount(1);
  await expect(sectionOf(page, "Terlambat")).toContainText("Bayar listrik");
  await expect(sectionOf(page, "Hari ini")).toContainText("Telepon tukang");
  await expect(sectionOf(page, "7 hari ke depan")).toContainText("Servis motor");
  await expect(checkboxOf(page, "Ganti oli")).toHaveCount(0);

  await checkboxOf(page, "Bayar listrik").click();
  await expect(sectionOf(page, "Terlambat")).toBeHidden();
  await expect(page.getByText("Bayar listrik: Selesai")).toBeAttached();

  // Dashboard hanya membaca data yang sama; tidak ada salinannya di Tasks.
  await openTasks(page);
  await expect(checkboxOf(page, "Bayar listrik")).toBeHidden();
  expect(await readStore(page, "tasks")).toHaveLength(4);
});

test("tangkap cepat menyimpan catatan dan membiarkan isian siap dipakai", async ({
  page,
}) => {
  await openDashboard(page);
  await captureOf(page).fill("Ide hadiah");
  await page.getByRole("button", { name: "Simpan sebagai catatan" }).click();
  await expect(statusOf(page)).toHaveText("Catatan “Ide hadiah” disimpan.");
  await expect(captureOf(page)).toBeFocused();
  await expect(captureOf(page)).toHaveValue("");
  await expect(sectionOf(page, "Catatan terbaru")).toContainText("Ide hadiah");

  await page.getByRole("link", { name: "Buka catatan" }).click();
  await expect(titleOf(page)).toHaveValue("Ide hadiah");
});

test("teks yang gagal disimpan kembali ke isian", async ({ page }) => {
  await openDashboard(page);
  await breakSaving(page, "tasks");
  await captureOf(page).fill("Beli semen");
  await captureOf(page).press("Enter");
  await expectToast(page, /Penyimpanan di perangkat ini gagal/);
  await expect(captureOf(page)).toHaveValue("Beli semen");

  await restoreSaving(page);
  await captureOf(page).press("Enter");
  await expect(statusOf(page)).toHaveText("Tugas “Beli semen” ditambahkan.");
});

test("project aktif dan catatan mengikuti perubahan dari tab lain", async ({
  page,
  context,
}) => {
  await openDashboard(page);
  const other = await context.newPage();
  await createProject(other, "Renovasi");
  await addTasks(other, ["Ukur dinding", "Beli cat"]);
  await checkboxOf(other, "Ukur dinding").click();
  await expect(sectionOf(page, "Project aktif")).toContainText(
    "1 dari 2 tugas belum selesai",
  );

  await createNote(other, "Warna cat");
  await expectSaved(other);
  await expect(sectionOf(page, "Catatan terbaru")).toContainText("Warna cat");

  await chooseFromMenu(other, "Tindakan untuk catatan ini", "Arsipkan");
  await expect(sectionOf(page, "Catatan terbaru")).not.toContainText("Warna cat");

  await page.getByRole("link", { name: "Renovasi" }).click();
  await expect(headingOf(page)).toHaveText("Renovasi");
});

test("tugas berpindah kelompok saat hari berganti", async ({ page }) => {
  await openDashboard(page);
  await captureTask(page, "Telepon tukang", "2026-12-24");
  await expect(sectionOf(page, "Hari ini")).toContainText("Telepon tukang");

  await page.clock.setSystemTime(new Date("2026-12-25T00:01:00"));
  await page.clock.runFor(61_000);
  await expect(sectionOf(page, "Terlambat")).toContainText("Telepon tukang");
  await expect(page.getByText("Jumat, 25 Desember 2026")).toBeVisible();
});

test("fokus kembali ke tugas yang pindah kelompok selagi panelnya terbuka", async ({
  page,
}) => {
  await openDashboard(page);
  await captureTask(page, "Telepon tukang", "2026-12-24");
  await openTaskPanel(page, "Telepon tukang");
  await panelOf(page).getByLabel("Tenggat").fill("2026-12-26");
  await expect(sectionOf(page, "7 hari ke depan")).toContainText("Telepon tukang");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Detail Telepon tukang" })).toBeFocused();
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("tidak meluber dengan judul panjang", async ({ page }) => {
    await openDashboard(page);
    await captureTask(page, "Ukur ".repeat(20).trim(), "2026-12-24");
    await expect(sectionOf(page, "Hari ini").getByRole("listitem")).toHaveCount(1);
    expect(await overflowOf(page)).toBe(0);
  });
});
