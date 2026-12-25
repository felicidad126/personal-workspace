import { expect, type Locator, type Page } from "@playwright/test";
import type { Task } from "@/modules/tasks/model/task";
import {
  addTasks,
  breakSaving,
  checkboxOf,
  chooseFromMenu,
  createNote,
  createProject,
  expectSaved,
  expectTasks,
  expectToast,
  headingOf,
  openTaskPanel,
  openTasks,
  overflowOf,
  panelOf,
  pressTab,
  readStore,
  restoreSaving,
  test,
} from "./support";

const readTask = async (page: Page, title: string): Promise<Task | undefined> =>
  ((await readStore(page, "tasks")) as Task[]).find((task) => task.title === title);
const titleInput = (page: Page, index = 0) =>
  page.locator("main .task-title:visible").nth(index);
const rowOf = (page: Page, title: string) =>
  page.locator("main .task-row", { has: checkboxOf(page, title) });
const groupOf = (page: Page, label: string) =>
  page.locator(".task-group", { has: page.locator("summary", { hasText: label }) });
const closePanel = async (page: Page) => {
  await panelOf(page).getByRole("button", { name: "Tutup" }).click();
  await expect(panelOf(page)).toBeHidden();
};
const setStatus = async (page: Page, title: string, status: string) => {
  await page.getByRole("button", { name: `Tindakan untuk ${title}` }).click();
  await page.getByRole("menuitemradio", { name: status }).click();
};

/** Tanggal kalender dalam bentuk yang diterima `<input type="date">`. */
const dateFromToday = (days: number): string => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days))
    .toISOString()
    .slice(0, 10);
};

test("tugas dapat ditambah, diubah, dan dihapus, dan bertahan setelah refresh", async ({
  page,
}) => {
  await openTasks(page);
  await expect(page.getByText("Belum ada tugas")).toBeVisible();
  await addTasks(page, ["Beli cat", "Ukur dinding"]);
  await expect(page.getByLabel("Tambah tugas")).toBeFocused();
  await expect(page.getByLabel("Tambah tugas")).toHaveValue("");
  await expectTasks(page, ["Beli cat", "Ukur dinding"]);

  await openTaskPanel(page, "Beli cat");
  const panel = panelOf(page);
  await panel.getByLabel("Judul", { exact: true }).fill("Beli cat putih");
  await panel.getByLabel("Prioritas").selectOption("Tinggi");
  await panel.getByLabel("Status").selectOption("Sedang dikerjakan");
  await panel.getByLabel("Deskripsi").fill("Dua kaleng\nwarna netral");
  await closePanel(page);
  await page.reload();
  await expectTasks(page, ["Beli cat putih", "Ukur dinding"]);
  await expect(groupOf(page, "Sedang dikerjakan")).toContainText("Prioritas tinggi");
  await openTaskPanel(page, "Beli cat putih");
  await expect(panel.getByLabel("Deskripsi")).toHaveValue("Dua kaleng\nwarna netral");
  await expect(panel.getByLabel("Status")).toHaveValue("in_progress");

  await panel.getByRole("button", { name: "Hapus tugas…" }).click();
  await expect(page.getByText("“Beli cat putih” akan dihapus permanen.")).toBeVisible();
  await page.getByRole("button", { name: "Hapus tugas", exact: true }).click();
  await expect(panel).toBeHidden();
  await expectTasks(page, ["Ukur dinding"]);
  await page.reload();
  await expectTasks(page, ["Ukur dinding"]);
});

test("judul dapat diedit langsung di daftar", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const title = titleInput(page);

  await title.fill("Beli kuas");
  await title.press("Enter");
  await expect(checkboxOf(page, "Beli kuas")).toBeVisible();
  await expect(title).toBeFocused();

  await title.fill("Salah ketik");
  await title.press("Escape");
  await expect(title).toHaveValue("Beli kuas");
  await title.fill("   ");
  await title.press("Enter");
  await expect(title).toHaveValue("Beli kuas");

  await title.fill("Beli rol");
  await page.getByLabel("Tambah tugas").focus();
  await expect(checkboxOf(page, "Beli rol")).toBeVisible();
  await page.reload();
  await expectTasks(page, ["Beli rol"]);
});

test("perubahan yang gagal disimpan di daftar dijelaskan dan dikembalikan", async ({
  page,
}) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  await breakSaving(page, "tasks");
  await checkboxOf(page, "Beli cat").click();

  await expectToast(page, /Penyimpanan di perangkat ini gagal/);
  await expect(checkboxOf(page, "Beli cat")).not.toBeChecked();
  await expectTasks(page, ["Beli cat"]);
});

test("tugas selesai mencatat waktunya, dan membukanya lagi menghapusnya", async ({
  page,
}) => {
  await openTasks(page);
  await addTasks(page, ["Satu", "Dua"]);
  const startedAt = Date.now();

  await checkboxOf(page, "Satu").focus();
  await page.keyboard.press("Space");
  const done = groupOf(page, "Selesai");
  await expect(done.locator("summary")).toContainText("1");
  // Kelompoknya tertutup, dan fokus pindah ke tugas berikutnya, bukan hilang.
  await expectTasks(page, ["Dua"]);
  await expect(checkboxOf(page, "Dua")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Satu: Selesai" })).toHaveCount(
    1,
  );
  const completed = await readTask(page, "Satu");
  expect(completed?.status).toBe("done");
  expect(completed?.completedAt).toBeGreaterThanOrEqual(startedAt);

  await page.keyboard.press("Space");
  await expectTasks(page, []);
  await expect(page.getByLabel("Tambah tugas")).toBeFocused();

  await done.locator("summary").click();
  await expect(checkboxOf(page, "Satu")).toBeChecked();
  await checkboxOf(page, "Satu").click();
  await expect(groupOf(page, "Akan dikerjakan")).toBeVisible();
  await expect(checkboxOf(page, "Satu")).not.toBeChecked();
  expect(await readTask(page, "Satu")).not.toHaveProperty("completedAt");

  await setStatus(page, "Dua", "Dibatalkan");
  await expect(groupOf(page, "Dibatalkan")).toBeVisible();
  expect(await readTask(page, "Dua")).not.toHaveProperty("completedAt");
});

test("subtugas berada di bawah induknya dan terhapus bersamanya", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Cat kamar", "Lain"]);
  await openTaskPanel(page, "Cat kamar");
  const panel = panelOf(page);
  for (const title of ["Amplas", "Lapisi"]) {
    await panel.getByLabel("Tambah subtugas").fill(title);
    await panel.getByLabel("Tambah subtugas").press("Enter");
    await expect(
      panel.getByRole("checkbox", { name: `Selesai: ${title}` }),
    ).toBeVisible();
  }
  // Panel subtugas terbuka di atas panel induknya, dan Escape hanya menutup yang teratas.
  await panel.getByRole("button", { name: "Detail Lapisi" }).click();
  await expect(panel).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Detail Lapisi" })).toBeFocused();
  await closePanel(page);

  const subtasks = page.getByRole("list", { name: "Subtugas Cat kamar" });
  await expect(subtasks.getByRole("listitem")).toHaveCount(2);
  await expectTasks(page, ["Cat kamar", "Amplas", "Lapisi", "Lain"]);
  await checkboxOf(page, "Amplas").click();
  await expect(rowOf(page, "Cat kamar")).toContainText("1 dari 2 subtugas selesai");
  await page.reload();
  await expect(checkboxOf(page, "Amplas")).toBeChecked();
  await expect(rowOf(page, "Cat kamar")).toContainText("1 dari 2 subtugas selesai");

  // Subtugas tidak memiliki subtugas maupun project sendiri.
  await openTaskPanel(page, "Lapisi");
  await expect(panel.getByText("Subtugas dari “Cat kamar”")).toBeVisible();
  await expect(panel.getByLabel("Tambah subtugas")).toHaveCount(0);
  await expect(panel.getByLabel("Project")).toHaveCount(0);
  await closePanel(page);

  await chooseFromMenu(page, "Tindakan untuk Cat kamar", "Hapus…");
  await expect(
    page.getByText("“Cat kamar” dan 2 subtugasnya akan dihapus permanen."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Batal" }).click();
  await expectTasks(page, ["Cat kamar", "Amplas", "Lapisi", "Lain"]);
  await chooseFromMenu(page, "Tindakan untuk Cat kamar", "Hapus…");
  await page.getByRole("button", { name: "Hapus tugas", exact: true }).click();
  await expectTasks(page, ["Lain"]);
  expect(await readStore(page, "tasks")).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Tindakan untuk Lain" })).toBeFocused();
});

test("urutan dapat diubah lewat menu dan bertahan setelah refresh", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["A", "B", "C"]);

  await chooseFromMenu(page, "Tindakan untuk C", "Naikkan");
  await expectTasks(page, ["A", "C", "B"]);
  await expect(page.getByRole("button", { name: "Tindakan untuk C" })).toBeFocused();
  await chooseFromMenu(page, "Tindakan untuk A", "Turunkan");
  await expectTasks(page, ["C", "A", "B"]);
  await page.reload();
  await expectTasks(page, ["C", "A", "B"]);

  await page.getByRole("button", { name: "Tindakan untuk C" }).click();
  await expect(page.getByRole("menuitem", { name: "Naikkan" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Turunkan" })).toBeEnabled();
});

test("filter project dan prioritas berlaku untuk daftar dan tugas baru", async ({
  page,
}) => {
  await createProject(page, "Renovasi");
  await openTasks(page);
  await addTasks(page, ["Bebas"]);
  const project = page.getByRole("combobox", { name: "Project" });
  const priority = page.getByRole("combobox", { name: "Prioritas" });

  await project.selectOption("Renovasi");
  await expect(page.getByText("Tidak ada tugas yang cocok")).toBeVisible();
  await priority.selectOption("Mendesak");
  await addTasks(page, ["Atap bocor"]);
  await expectTasks(page, ["Atap bocor"]);
  await expect(rowOf(page, "Atap bocor")).toContainText("Prioritas mendesak");
  await expect(
    rowOf(page, "Atap bocor").getByRole("link", { name: "Renovasi" }),
  ).toBeVisible();

  // Pilihan bertahan saat kembali dari halaman lain.
  await rowOf(page, "Atap bocor").getByRole("link", { name: "Renovasi" }).click();
  await expect(headingOf(page)).toHaveText("Renovasi");
  await page.goBack();
  await expect(project.locator("option:checked")).toHaveText("Renovasi");
  await expectTasks(page, ["Atap bocor"]);

  await priority.selectOption("Semua prioritas");
  await project.selectOption("Tanpa project");
  await expectTasks(page, ["Bebas"]);
  await project.selectOption("Semua project");
  await expectTasks(page, ["Bebas", "Atap bocor"]);
});

test("tenggat yang lewat ditandai terlambat selama tugas belum selesai", async ({
  page,
}) => {
  await openTasks(page);
  await addTasks(page, ["Bayar listrik"]);
  const row = rowOf(page, "Bayar listrik");
  const setDueDate = async (value: string) => {
    await openTaskPanel(page, "Bayar listrik");
    await panelOf(page).getByLabel("Tenggat").fill(value);
    await closePanel(page);
  };

  await setDueDate(dateFromToday(1));
  await expect(row).toContainText("Tenggat besok");
  await expect(row).not.toContainText("Terlambat");
  await setDueDate(dateFromToday(-1));
  await expect(row).toContainText("Terlambat, tenggat kemarin");
  await page.reload();
  await expect(row).toContainText("Terlambat, tenggat kemarin");
  expect((await readTask(page, "Bayar listrik"))?.dueDate).toBe(
    Date.parse(dateFromToday(-1)),
  );

  await setStatus(page, "Bayar listrik", "Dibatalkan");
  await groupOf(page, "Dibatalkan").locator("summary").click();
  await expect(row).toContainText("Tenggat kemarin");
  await expect(row).not.toContainText("Terlambat");

  await setDueDate("");
  await expect(row).not.toContainText("enggat");
  expect(await readTask(page, "Bayar listrik")).not.toHaveProperty("dueDate");
});

test("penanda terlambat menyesuaikan saat hari berganti", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Bayar listrik"]);
  await openTaskPanel(page, "Bayar listrik");
  await panelOf(page).getByLabel("Tenggat").fill(dateFromToday(0));
  await closePanel(page);
  const row = rowOf(page, "Bayar listrik");
  await expect(row).toContainText("Tenggat hari ini");

  await page.clock.setFixedTime(Date.now() + 24 * 60 * 60 * 1000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(row).toContainText("Terlambat, tenggat kemarin");
});

test("panel menyimpan sendiri, juga bila langsung ditutup setelah mengetik", async ({
  page,
}) => {
  await openTasks(page);
  await addTasks(page, ["Draf"]);
  const panel = panelOf(page);
  const title = panel.getByLabel("Judul", { exact: true });

  await openTaskPanel(page, "Draf");
  await title.press("End");
  await page.keyboard.type(" pertama");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expectTasks(page, ["Draf pertama"]);
  await expect(page.getByRole("button", { name: "Detail Draf pertama" })).toBeFocused();

  await openTaskPanel(page, "Draf pertama");
  await panel.getByLabel("Deskripsi").pressSequentially("Catatan singkat");
  await closePanel(page);
  await expect
    .poll(async () => (await readTask(page, "Draf pertama"))?.description)
    .toBe("Catatan singkat");

  // Mengetik lagi setelah penyimpanan otomatis tidak kehilangan spasi maupun posisi kursor.
  await openTaskPanel(page, "Draf pertama");
  await title.press("End");
  await page.keyboard.type(" lalu ");
  await expect.poll(() => readTask(page, "Draf pertama lalu")).toBeDefined();
  await page.keyboard.type("kedua");
  await expect(title).toHaveValue("Draf pertama lalu kedua");
  await expect.poll(() => readTask(page, "Draf pertama lalu kedua")).toBeDefined();

  await title.fill("");
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByText("Tugas harus punya judul.")).toBeVisible();
  await panel.getByLabel("Deskripsi").focus();
  await expect(title).toHaveValue("Draf pertama lalu kedua");
  await closePanel(page);
  await page.reload();
  await expectTasks(page, ["Draf pertama lalu kedua"]);
});

test("panel tetap terbuka bila penyimpanan gagal, dan menawarkan membuang", async ({
  page,
}) => {
  await openTasks(page);
  await addTasks(page, ["Rapuh"]);
  const panel = panelOf(page);
  const title = panel.getByLabel("Judul", { exact: true });
  const question = page.getByRole("dialog", { name: "Tutup tanpa menyimpan?" });

  await openTaskPanel(page, "Rapuh");
  await breakSaving(page, "tasks");
  await title.fill("Jangan hilang");
  await panel.getByRole("button", { name: "Tutup" }).click();
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Batal" }).click();
  await expect(panel.getByRole("alert").first()).toContainText("gagal diakses");
  await expect(title).toHaveValue("Jangan hilang");

  await restoreSaving(page);
  await closePanel(page);
  await expectTasks(page, ["Jangan hilang"]);

  await openTaskPanel(page, "Jangan hilang");
  await breakSaving(page, "tasks");
  // Pilihan yang gagal disimpan kembali ke nilai sebenarnya.
  await panel.getByLabel("Prioritas").selectOption("Mendesak");
  await expect(panel.getByRole("alert").first()).toContainText("gagal diakses");
  await expect(panel.getByLabel("Prioritas")).toHaveValue("medium");
  await title.fill("Dibuang");
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Buang perubahan" }).click();
  await expect(panel).toBeHidden();
  await expectTasks(page, ["Jangan hilang"]);
});

test("tombol kembali menutup panel dan tetap menyimpan", async ({ page }) => {
  await page.goto("/#/notes");
  await openTasks(page);
  await addTasks(page, ["Draf"]);
  await openTaskPanel(page, "Draf");
  await panelOf(page).getByLabel("Judul", { exact: true }).fill("Tersimpan");
  await page.goBack();

  await expect(headingOf(page)).toHaveText("Catatan");
  await expect(panelOf(page)).toBeHidden();
  await expect(headingOf(page)).toBeFocused();
  await openTasks(page);
  await expectTasks(page, ["Tersimpan"]);
});

test("catatan dapat ditautkan ke tugas dan dilepas saat dihapus", async ({ page }) => {
  await createNote(page, "Ukuran kamar");
  await expectSaved(page);
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const panel = panelOf(page);

  await openTaskPanel(page, "Beli cat");
  await panel.getByRole("button", { name: "Tautkan catatan…" }).click();
  await page.getByLabel("Cari judul").fill("ukuran");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("link", { name: "Ukuran kamar" })).toBeVisible();
  await closePanel(page);
  await expect(
    rowOf(page, "Beli cat").getByRole("link", { name: "Catatan terkait" }),
  ).toBeVisible();

  await openTaskPanel(page, "Beli cat");
  await panel.getByRole("link", { name: "Ukuran kamar" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByLabel("Judul", { exact: true })).toHaveValue("Ukuran kamar");
  await expectTasks(page, ["Beli cat"]);

  await chooseFromMenu(page, "Tindakan untuk catatan ini", "Hapus…");
  await page.getByRole("button", { name: "Hapus catatan" }).click();
  await expect(page.getByText("Belum ada catatan")).toBeVisible();
  await openTasks(page);
  await expectTasks(page, ["Beli cat"]);
  await expect(page.getByRole("link", { name: "Catatan terkait" })).toHaveCount(0);
  expect(await readTask(page, "Beli cat")).not.toHaveProperty("pageId");
});

test("tab lain mengikuti perubahan, dan edit bersamaan tidak saling menimpa", async ({
  page,
  context,
}) => {
  await openTasks(page);
  const other = await context.newPage();
  await openTasks(other);
  await addTasks(page, ["Bersama"]);
  await expectTasks(other, ["Bersama"]);

  await Promise.all([openTaskPanel(page, "Bersama"), openTaskPanel(other, "Bersama")]);
  await Promise.all([
    panelOf(page).getByLabel("Judul", { exact: true }).fill("Judul baru"),
    panelOf(other).getByLabel("Prioritas").selectOption("Rendah"),
  ]);
  for (const tab of [page, other]) {
    await expect(panelOf(tab).getByLabel("Prioritas")).toHaveValue("low");
    await expect(panelOf(tab).getByLabel("Judul", { exact: true })).toHaveValue(
      "Judul baru",
    );
  }

  await panelOf(page).getByRole("button", { name: "Hapus tugas…" }).click();
  await page.getByRole("button", { name: "Hapus tugas", exact: true }).click();
  for (const tab of [page, other]) {
    await expect(panelOf(tab)).toBeHidden();
    await expect(tab.getByText("Belum ada tugas")).toBeVisible();
  }
});

/** Menekan Tab sampai `target` terfokus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(target).toBeFocused({ timeout: 50 });
  }).toPass({ intervals: [0], timeout: 5_000 });
}

test("semua tindakan dapat dilakukan hanya dengan keyboard", async ({ page }) => {
  await openTasks(page);
  await tabTo(page, page.getByLabel("Tambah tugas"));
  await page.keyboard.type("Satu");
  await page.keyboard.press("Enter");
  await expect(checkboxOf(page, "Satu")).toBeVisible();
  await page.keyboard.type("Dua");
  await page.keyboard.press("Enter");
  await expect(checkboxOf(page, "Dua")).toBeVisible();

  const menu = page.getByRole("button", { name: "Tindakan untuk Satu" });
  await tabTo(page, menu);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Detail…" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("menuitemradio", { name: "Sedang dikerjakan" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(groupOf(page, "Sedang dikerjakan")).toBeVisible();
  await expect(menu).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Detail…" })).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = panelOf(page);
  await expect(panel.getByRole("button", { name: "Tutup" })).toBeFocused();
  await tabTo(page, panel.getByLabel("Prioritas"));
  await page.keyboard.press("ArrowUp");
  await expect(panel.getByLabel("Prioritas")).toHaveValue("high");
  await tabTo(page, panel.getByLabel("Tambah subtugas"));
  await page.keyboard.type("Bagian");
  await page.keyboard.press("Enter");
  await tabTo(page, panel.getByLabel("Judul tugas"));
  // Escape pertama hanya membatalkan edit judul subtugas, bukan menutup panel.
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await expect(panel.getByLabel("Judul tugas")).toHaveValue("Bagian");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(rowOf(page, "Satu")).toContainText("Prioritas tinggi");
});

test("daftar panjang tetap dapat dijelajahi dengan Tab sampai baris terakhir", async ({
  page,
}) => {
  await openTasks(page);
  const titles = Array.from({ length: 32 }, (_, index) => `Tugas ${index + 1}`);
  await addTasks(page, titles);
  await page.reload();
  await expectTasks(page, titles);

  // Baris ke-25 dan seterusnya baru ditata browser saat mendekati layar.
  await checkboxOf(page, "Tugas 20").focus();
  const reached = new Set<string>();
  for (let step = 0; step < 60 && !reached.has("Tugas 32"); step += 1) {
    await pressTab(page);
    const title = await page.evaluate(() => {
      const element = document.activeElement;
      const { top = -1, bottom = -1 } = element?.getBoundingClientRect() ?? {};
      const middle = (top + bottom) / 2;
      if (middle < 0 || middle > innerHeight) {
        throw new Error(`Fokus di luar layar (${top}–${bottom}): ${element?.outerHTML}`);
      }
      return element?.closest(".task")?.querySelector("textarea")?.value ?? "";
    });
    reached.add(title);
  }
  expect([...reached]).toEqual(titles.slice(19));
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("daftar dan panel dengan teks panjang tidak meluber", async ({ page }) => {
    const long = "Pertanggungjawabanpelaksanaananggarandepartemen2026";
    await createProject(page, long);
    await openTasks(page);
    await page.getByRole("combobox", { name: "Project" }).selectOption(long);
    await addTasks(page, [`${long}${long}`, "Pendek"]);
    expect(await overflowOf(page)).toBe(0);

    // Judul panjang terlihat seluruhnya.
    const hidden = await titleInput(page).evaluate(
      ({ scrollHeight, clientHeight }) => scrollHeight - clientHeight,
    );
    expect(hidden).toBeLessThanOrEqual(0);

    // Tombol detail tidak ditampilkan; panel tetap terjangkau lewat menu.
    await expect(page.getByRole("button", { name: "Detail Pendek" })).toBeHidden();
    await page.getByRole("button", { name: `Tindakan untuk ${long}` }).click();
    const box = await page.getByRole("menu").boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
    await page.getByRole("menuitem", { name: "Detail…" }).click();
    const panel = panelOf(page);
    await panel.getByLabel("Tambah subtugas").fill(long);
    await panel.getByLabel("Tambah subtugas").press("Enter");
    await expect(
      panel.getByRole("checkbox", { name: `Selesai: ${long}`, exact: true }),
    ).toBeVisible();
    await panel.getByLabel("Deskripsi").fill(`${long}${long}`);
    expect(await overflowOf(page)).toBe(0);
    await closePanel(page);
    await expect(page.getByRole("list", { name: /^Subtugas/ })).toBeVisible();
    expect(await overflowOf(page)).toBe(0);
  });
});
