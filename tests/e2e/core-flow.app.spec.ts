import { expect, type Page } from "@playwright/test";
import {
  addTasks,
  cellAt,
  checkboxOf,
  contentsOf,
  editorOf,
  expectEditorFocused,
  expectSaved,
  goOffline,
  headingOf,
  PNG,
  pressSearchShortcut,
  test,
  titleOf,
} from "./support";

test.use({ serviceWorkers: "allow" });

const openSection = async (page: Page, name: string) => {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(headingOf(page)).toHaveText(name);
};

/** Satu cerita utuh, dari kunjungan pertama sampai pindah perangkat tanpa internet. */
test("catatan, tugas, project, dan database tetap utuh sampai di perangkat lain", async ({
  page,
  site,
  openProfile,
}) => {
  await test.step("kunjungan pertama", async () => {
    await page.goto(site.url);
    await expect(headingOf(page)).toHaveText("Dasbor");
    await expect(page.getByText("Belum ada yang dirangkum")).toBeVisible();
  });

  await test.step("project dengan tugas", async () => {
    await openSection(page, "Project");
    await page.getByRole("button", { name: "Project baru" }).click();
    await page.getByRole("textbox", { name: "Nama" }).fill("Renovasi");
    await page.getByRole("button", { name: "Buat project" }).click();
    await expect(headingOf(page)).toHaveText("Renovasi");
    await addTasks(page, ["Beli cat", "Ukur dinding"]);
    await checkboxOf(page, "Ukur dinding").click();
    // Tugas yang selesai pindah ke bagian yang tertutup.
    await expect(checkboxOf(page, "Ukur dinding")).toBeHidden();
  });

  await test.step("catatan bergambar di dalam project", async () => {
    await page.getByRole("button", { name: "Catatan baru" }).click();
    await expect(titleOf(page)).toBeFocused();
    await page.keyboard.type("Rencana dapur");
    await page.keyboard.press("Enter");
    await expectEditorFocused(page);
    await page.keyboard.type("Keramik putih tulang");
    await page.locator('input[type="file"]').setInputFiles(PNG);
    await expect(editorOf(page).locator("img")).toBeVisible();
    await expectSaved(page);
  });

  await test.step("database dengan satu baris", async () => {
    await openSection(page, "Database");
    await page.getByRole("button", { name: "Database baru" }).click();
    await page.getByRole("textbox", { name: "Nama" }).fill("Belanja");
    await page.getByRole("button", { name: "Buat database" }).click();
    await expect(headingOf(page)).toHaveText("Belanja");
    await page.getByRole("button", { name: "Tambah baris" }).click();
    await expect(page.locator("#cell-editor")).toBeFocused();
    await page.keyboard.type("Kuas besar");
    await page.keyboard.press("Enter");
    await expect(cellAt(page, 0, 0)).toHaveText("Kuas besar");
  });

  await test.step("pencarian", async () => {
    await pressSearchShortcut(page);
    await page.getByRole("combobox").fill("keramik");
    await expect(page.getByRole("option", { selected: true })).toContainText(
      "Rencana dapur",
    );
    await page.keyboard.press("Enter");
    await expect(titleOf(page)).toHaveValue("Rencana dapur");
  });

  const backup = await test.step("backup", async () => {
    await openSection(page, "Pengaturan");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Buat backup" }).first().click(),
    ]);
    return contentsOf(download);
  });

  const context = await openProfile();
  const other = await context.newPage();
  await test.step("pemulihan di perangkat lain", async () => {
    await other.goto(`${site.url}#/settings`);
    await other
      .locator('[data-section="backup"] input[type=file]')
      .setInputFiles({ name: "b.zip", mimeType: "application/zip", buffer: backup });
    const dialog = other.getByRole("dialog");
    await dialog.getByRole("button", { name: "Pulihkan data" }).click();
    await expect(dialog).toContainText(
      "1 catatan, 2 tugas, 1 project, 1 database, 1 baris database, 1 lampiran",
    );
    await dialog.getByRole("button", { name: "Selesai" }).click();
    await expect(other.locator('[data-section="app"]')).toContainText(
      "Aplikasi ini dapat dibuka tanpa internet.",
    );
  });

  await test.step("tanpa internet", async () => {
    await goOffline(context, site);
    await other.reload();
    await openSection(other, "Catatan");
    await other
      .getByRole("main")
      .getByRole("link", { name: /Rencana dapur/ })
      .click();
    await expect(editorOf(other)).toContainText("Keramik putih tulang");
    const image = editorOf(other).locator("img");
    await expect
      .poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBe(1);
    await editorOf(other).getByText("Keramik putih tulang").click();
    await other.keyboard.press("End");
    await other.keyboard.type(" dan biru");
    await expectSaved(other);
    await other.reload();
    await expect(editorOf(other)).toContainText("Keramik putih tulang dan biru");

    await openSection(other, "Database");
    await other.getByRole("link", { name: /Belanja/ }).click();
    await expect(cellAt(other, 0, 0)).toHaveText("Kuas besar");
    await openSection(other, "Tugas");
    await expect(checkboxOf(other, "Beli cat")).not.toBeChecked();
    await expect(checkboxOf(other, "Ukur dinding")).toBeHidden();
  });
});
