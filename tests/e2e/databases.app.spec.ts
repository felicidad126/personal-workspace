import { expect, type Page } from "@playwright/test";
import type { DatabaseRecord } from "@/modules/databases/model/database-record";
import type { DatabaseView } from "@/modules/databases/model/database-view";
import type { WorkspaceDatabase } from "@/modules/databases/model/workspace-database";
import {
  cellAt,
  chooseColumnAction,
  chooseFromMenu,
  columnButton,
  expectColumn,
  expectColumns,
  headingOf,
  overflowOf,
  readStore,
  seedDatabase,
  test,
} from "./support";

const STATUS = ["Belum", "Sedang", "Selesai"];
const BOOKS = {
  name: "Buku",
  columns: [
    { name: "Judul", type: "text" },
    { name: "Harga", type: "number" },
    { name: "Status", type: "select", options: STATUS },
    { name: "Genre", type: "multi_select", options: ["Fiksi", "Sejarah", "Sains"] },
  ],
  rows: [
    ["Kosmos", 90000, "Selesai", ["Sains", "Sejarah"]],
    ["Bumi Manusia", 45000, "Belum", ["Fiksi"]],
    ["Laskar Pelangi", undefined, "Sedang", ["Fiksi", "Sejarah"]],
    ["1984", 7500, "Belum", undefined],
  ],
};

const dialogOf = (page: Page, name: string | RegExp) =>
  page.getByRole("dialog", { name });
const buttonOf = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const statusOf = (page: Page) => page.getByRole("main").getByRole("status");
const readRecords = async (page: Page) =>
  (await readStore(page, "databaseRecords")) as DatabaseRecord[];
const readDatabase = async (page: Page) =>
  ((await readStore(page, "databases")) as WorkspaceDatabase[])[0];
const readView = async (page: Page) =>
  ((await readStore(page, "databaseViews")) as DatabaseView[])[0];

/** Isi semua record sebagai pasangan nama kolom dan nilai, tanpa ID yang acak. */
async function readTable(page: Page): Promise<Record<string, unknown>[]> {
  const properties = (await readDatabase(page))?.properties ?? [];
  const names = new Map(properties.map(({ id, name }) => [id, name]));
  const records = (await readRecords(page)).sort((a, b) => a.position - b.position);
  return records.map(({ values }) =>
    Object.fromEntries(Object.entries(values).map(([id, v]) => [names.get(id) ?? id, v])),
  );
}

async function openPanel(page: Page, button: string, title = button) {
  await page.getByRole("button", { name: button }).click();
  const panel = dialogOf(page, title);
  await expect(panel).toBeVisible();
  return panel;
}

async function closePanel(page: Page): Promise<void> {
  await buttonOf(page, "Tutup").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.describe("daftar database", () => {
  test("database dibuat, diganti nama, dan bertahan setelah refresh", async ({
    page,
  }) => {
    await page.goto("/#/databases");
    await expect(page.getByText("Belum ada database")).toBeVisible();
    await buttonOf(page, "Database baru").click();
    await buttonOf(page, "Buat database").click();
    const name = page.getByRole("textbox", { name: "Nama" });
    await expect(page.getByText("Isi nama database.")).toBeVisible();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await name.fill("  Inventaris ");
    await page.keyboard.press("Enter");

    await expect(headingOf(page)).toHaveText("Inventaris");
    await expect(page).toHaveTitle("Inventaris · Personal Workspace");
    await expectColumns(page, ["Nama"]);
    await expect(statusOf(page)).toContainText("Belum ada baris");
    await expect(
      page.getByRole("link", { name: "Database", exact: true }),
    ).toHaveAttribute("aria-current", "page");

    await chooseFromMenu(page, "Tindakan untuk database ini", "Ganti nama…");
    await expect(name).toHaveValue("Inventaris");
    await name.fill("Inventaris rumah");
    await buttonOf(page, "Simpan nama").click();
    await expect(headingOf(page)).toHaveText("Inventaris rumah");
    await expect(page).toHaveTitle("Inventaris rumah · Personal Workspace");
    await page.reload();
    await expect(headingOf(page)).toHaveText("Inventaris rumah");
  });

  test("menghapus dari daftar ikut menghapus baris dan view-nya saja", async ({
    page,
  }) => {
    await seedDatabase(page, { ...BOOKS, name: "Arsip" });
    await seedDatabase(page, BOOKS);
    await page.getByRole("link", { name: "Semua database" }).click();
    const items = page.locator(".note-item");
    await expect(items).toHaveCount(2);
    await expect(items.nth(1)).toContainText("Buku");
    await expect(items.nth(1)).toContainText("4 baris");
    await expect(items.nth(1)).toContainText("4 kolom");

    await chooseFromMenu(page, "Tindakan untuk Arsip", "Hapus…");
    const dialog = dialogOf(page, "Hapus database ini?");
    await expect(dialog).toContainText("“Arsip” dan 4 barisnya akan dihapus permanen.");
    await dialog.getByRole("button", { name: "Batal" }).click();
    await expect(items).toHaveCount(2);

    await chooseFromMenu(page, "Tindakan untuk Arsip", "Hapus…");
    await buttonOf(page, "Hapus database").click();
    await expect(items).toHaveCount(1);
    expect(await readStore(page, "databases")).toHaveLength(1);
    expect(await readRecords(page)).toHaveLength(4);
    expect(await readStore(page, "databaseViews")).toHaveLength(1);
  });

  test("menghapus dari halamannya kembali ke daftar", async ({ page }) => {
    const id = await seedDatabase(page, { ...BOOKS, rows: [] });
    await chooseFromMenu(page, "Tindakan untuk database ini", "Hapus…");
    await expect(dialogOf(page, "Hapus database ini?")).toContainText(
      "“Buku” akan dihapus permanen.",
    );
    await buttonOf(page, "Hapus database").click();
    await expect(headingOf(page)).toHaveText("Database");
    await expect(page.getByText("Belum ada database")).toBeVisible();

    await page.goto(`/#/databases/${id}`);
    await expect(headingOf(page)).toHaveText("Database tidak ditemukan");
    await expect(page.getByRole("grid")).toHaveCount(0);
  });
});

test.describe("kolom", () => {
  test("form menolak nama dan pilihan yang belum benar", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    await buttonOf(page, "Tambah kolom").click();
    const dialog = dialogOf(page, "Kolom baru");
    const name = dialog.getByRole("textbox", { name: "Nama" });
    const submit = dialog.getByRole("button", { name: "Tambah kolom" });
    await expect(name).toBeFocused();
    await submit.click();
    await expect(dialog.getByText("Isi nama kolom.")).toBeVisible();
    await expect(name).toBeFocused();
    await name.fill(" judul ");
    await expect(dialog.getByText("Nama ini sudah dipakai kolom lain.")).toBeVisible();
    await submit.click();
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await name.fill("Prioritas");
    await expect(name).toHaveAttribute("aria-invalid", "false");

    await dialog.getByLabel("Tipe").selectOption("Satu pilihan");
    const option = (index: number) =>
      dialog.getByRole("textbox", { name: `Pilihan ${index}` });
    await submit.click();
    await expect(dialog.getByText("Isi minimal satu pilihan.")).toBeVisible();
    await expect(option(1)).toBeFocused();
    await option(1).fill("Tinggi");
    await page.keyboard.press("Enter");
    await expect(option(2)).toBeFocused();
    await submit.click();
    await expect(dialog.getByText("Isi nama pilihan yang masih kosong")).toBeVisible();
    await option(2).fill("tinggi");
    await expect(dialog.getByText("Setiap pilihan harus berbeda.")).toBeVisible();
    await option(2).fill("Rendah");
    await dialog.getByRole("button", { name: "Naikkan Rendah" }).click();
    await expect(option(1)).toHaveValue("Rendah");
    await submit.click();

    await expect(dialog).toBeHidden();
    await expectColumns(page, ["Judul", "Harga", "Status", "Genre", "Prioritas"]);
    expect((await readDatabase(page))?.properties.at(-1)).toMatchObject({
      name: "Prioritas",
      type: "select",
      options: ["Rendah", "Tinggi"],
    });
  });

  test("ganti nama kolom tidak mengubah nilai", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    const before = await readRecords(page);
    await chooseColumnAction(page, "Harga", "Ubah kolom…");
    const dialog = dialogOf(page, "Ubah kolom");
    await dialog.getByRole("textbox", { name: "Nama" }).fill("Harga beli");
    await page.keyboard.press("Enter");
    // Tanpa dampak pada isi, tidak ada yang perlu disetujui.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectColumns(page, ["Judul", "Harga beli", "Status", "Genre"]);
    expect(await readRecords(page)).toEqual(before);
    await page.reload();
    await expectColumn(page, 1, ["90.000", "45.000", "", "7.500"]);
  });

  test("ganti tipe menyebutkan baris terdampak dan hanya mengubah kolom itu", async ({
    page,
  }) => {
    await seedDatabase(page, BOOKS);
    const before = await readRecords(page);
    await chooseColumnAction(page, "Judul", "Ubah kolom…");
    const form = dialogOf(page, "Ubah kolom");
    await form.getByLabel("Tipe").selectOption("Angka");
    await form.getByRole("button", { name: "Simpan perubahan" }).click();
    const confirm = dialogOf(page, "Ganti tipe “Judul” menjadi Angka?");
    await expect(confirm).toContainText("1 baris akan dikonversi.");
    await expect(confirm).toContainText("3 baris akan kehilangan isi kolom ini");

    await confirm.getByRole("button", { name: "Batal" }).click();
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Batal" }).click();
    expect(await readRecords(page)).toEqual(before);
    await expectColumn(page, 0, ["Kosmos", "Bumi Manusia", "Laskar Pelangi", "1984"]);

    await chooseColumnAction(page, "Judul", "Ubah kolom…");
    await form.getByLabel("Tipe").selectOption("Angka");
    await form.getByRole("button", { name: "Simpan perubahan" }).click();
    await buttonOf(page, "Ganti tipe").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectColumn(page, 0, ["", "", "", "1.984"]);
    await expectColumn(page, 1, ["90.000", "45.000", "", "7.500"]);
    await expectColumn(page, 2, ["Selesai", "Belum", "Sedang", "Belum"]);
    expect(await readTable(page)).toEqual([
      { Harga: 90000, Status: "Selesai", Genre: ["Sains", "Sejarah"] },
      { Harga: 45000, Status: "Belum", Genre: ["Fiksi"] },
      { Status: "Sedang", Genre: ["Fiksi", "Sejarah"] },
      { Judul: 1984, Harga: 7500, Status: "Belum" },
    ]);
  });

  test("hapus kolom menyebutkan jumlah isi yang ikut hilang", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    const before = await readRecords(page);
    await chooseColumnAction(page, "Harga", "Hapus kolom…");
    const confirm = dialogOf(page, "Hapus kolom ini?");
    await expect(confirm).toContainText("“Harga” beserta isinya di 3 baris");
    await confirm.getByRole("button", { name: "Batal" }).click();
    await expectColumns(page, ["Judul", "Harga", "Status", "Genre"]);
    expect(await readRecords(page)).toEqual(before);

    await chooseColumnAction(page, "Harga", "Hapus kolom…");
    await buttonOf(page, "Hapus kolom").click();
    await expectColumns(page, ["Judul", "Status", "Genre"]);
    expect(await readTable(page)).toEqual([
      { Judul: "Kosmos", Status: "Selesai", Genre: ["Sains", "Sejarah"] },
      { Judul: "Bumi Manusia", Status: "Belum", Genre: ["Fiksi"] },
      { Judul: "Laskar Pelangi", Status: "Sedang", Genre: ["Fiksi", "Sejarah"] },
      { Judul: "1984", Status: "Belum" },
    ]);
  });

  test("ganti nama pilihan diikuti sel dan filter, hapus pilihan mengosongkan", async ({
    page,
  }) => {
    await seedDatabase(page, BOOKS);
    const filters = await openPanel(page, "Filter");
    await filters.getByRole("button", { name: "Tambah filter" }).click();
    await filters.getByLabel("Kolom").selectOption("Genre");
    await filters.getByRole("combobox", { name: "Nilai" }).selectOption("Fiksi");
    await closePanel(page);
    await expectColumn(page, 0, ["Bumi Manusia", "Laskar Pelangi"]);

    const form = dialogOf(page, "Ubah kolom");
    await chooseColumnAction(page, "Genre", "Ubah kolom…");
    await form.getByRole("textbox", { name: "Pilihan 1" }).fill("Novel");
    await form.getByRole("button", { name: "Simpan perubahan" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(cellAt(page, 0, 3)).toHaveText("Novel");
    await expectColumn(page, 0, ["Bumi Manusia", "Laskar Pelangi"]);
    expect((await readView(page))?.filters).toMatchObject([{ value: "Novel" }]);

    await chooseColumnAction(page, "Genre", "Ubah kolom…");
    await form.getByRole("button", { name: "Hapus Sejarah" }).click();
    await form.getByRole("button", { name: "Simpan perubahan" }).click();
    const confirm = dialogOf(page, "Hapus pilihan yang masih dipakai?");
    await expect(confirm).toContainText("2 baris memakai pilihan yang dihapus.");
    await confirm.getByRole("button", { name: "Batal" }).click();
    await expect(form.getByRole("textbox", { name: /^Pilihan/ })).toHaveCount(2);
    expect((await readTable(page))[0]).toMatchObject({ Genre: ["Sains", "Sejarah"] });
    await form.getByRole("button", { name: "Simpan perubahan" }).click();
    await confirm.getByRole("button", { name: "Hapus pilihan" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await readTable(page)).map(({ Genre }) => Genre)).toEqual([
      ["Sains"],
      ["Novel"],
      ["Novel"],
      undefined,
    ]);
  });

  test("kolom digeser dan disembunyikan lewat menu, lalu diatur lewat panel", async ({
    page,
  }) => {
    await seedDatabase(page, BOOKS);
    await columnButton(page, "Judul").click();
    await expect(page.getByRole("menuitem", { name: "Geser ke kiri" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await page.getByRole("menuitem", { name: "Geser ke kanan" }).click();
    await expectColumns(page, ["Harga", "Judul", "Status", "Genre"]);
    await chooseColumnAction(page, "Status", "Sembunyikan");
    await expectColumns(page, ["Harga", "Judul", "Genre"]);
    await page.reload();
    await expectColumns(page, ["Harga", "Judul", "Genre"]);

    const panel = await openPanel(page, "Atur kolom");
    await expect(panel.getByRole("checkbox", { name: "Status" })).not.toBeChecked();
    await panel.getByRole("checkbox", { name: "Status" }).check();
    await panel.getByRole("checkbox", { name: "Genre" }).uncheck();
    await panel.getByRole("button", { name: "Naikkan Judul" }).click();
    await expect(panel.getByRole("button", { name: "Naikkan Judul" })).toBeFocused();
    // Ditutup sebelum jeda penyimpanan habis.
    await page.keyboard.press("Escape");
    await expectColumns(page, ["Judul", "Harga", "Status"]);
    await page.reload();
    await expectColumns(page, ["Judul", "Harga", "Status"]);
    expect(await readTable(page)).toHaveLength(4);
  });

  test("kolom terakhir tidak dapat disembunyikan atau dihapus", async ({ page }) => {
    await seedDatabase(page, {
      name: "Satu",
      columns: [{ name: "Nama", type: "text" }],
      rows: [["a"]],
    });
    await columnButton(page, "Nama").click();
    for (const name of ["Sembunyikan", "Hapus kolom…"]) {
      await expect(page.getByRole("menuitem", { name })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    }
    await page.keyboard.press("Escape");
    const panel = await openPanel(page, "Atur kolom");
    await expect(panel.getByRole("checkbox", { name: "Nama" })).toBeDisabled();
  });
});

test.describe("urutan dan filter", () => {
  test("mengurutkan lewat menu kolom dan bertahan setelah refresh", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    const header = page.getByRole("columnheader", { name: "Harga", exact: true });
    await chooseColumnAction(page, "Harga", "Urutkan naik");
    await expectColumn(page, 0, ["1984", "Bumi Manusia", "Kosmos", "Laskar Pelangi"]);
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await expect(buttonOf(page, "Urutkan (1)")).toBeVisible();
    await page.reload();
    await expectColumn(page, 0, ["1984", "Bumi Manusia", "Kosmos", "Laskar Pelangi"]);

    await chooseColumnAction(page, "Harga", "Urutkan turun");
    // Yang kosong tetap di akhir.
    await expectColumn(page, 0, ["Kosmos", "Bumi Manusia", "1984", "Laskar Pelangi"]);
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await chooseColumnAction(page, "Harga", "Hapus urutan");
    await expectColumn(page, 0, ["Kosmos", "Bumi Manusia", "Laskar Pelangi", "1984"]);
    await expect(header).not.toHaveAttribute("aria-sort");
  });

  test("beberapa urutan diatur lewat panel", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    const panel = await openPanel(page, "Urutkan");
    const add = panel.getByRole("button", { name: "Tambah urutan" });
    await add.click();
    await panel.getByLabel("Kolom").selectOption("Status");
    await add.click();
    await panel.getByLabel("Kolom").nth(1).selectOption("Harga");
    await panel.getByLabel("Arah").nth(1).selectOption("Turun");
    await closePanel(page);
    // Status mengikuti urutan pilihannya, bukan abjad.
    await expectColumn(page, 0, ["Bumi Manusia", "1984", "Laskar Pelangi", "Kosmos"]);
    await expect(page.locator("th[aria-sort]")).toHaveCount(1);
    await expect(buttonOf(page, "Urutkan (2)")).toBeVisible();
    await page.reload();
    await expectColumn(page, 0, ["Bumi Manusia", "1984", "Laskar Pelangi", "Kosmos"]);

    await openPanel(page, "Urutkan (2)", "Urutkan");
    await panel.getByRole("button", { name: "Hapus urutan Status" }).click();
    await closePanel(page);
    await expectColumn(page, 0, ["Kosmos", "Bumi Manusia", "1984", "Laskar Pelangi"]);
  });

  test("filter diterapkan bersama-sama dan bertahan setelah refresh", async ({
    page,
  }) => {
    await seedDatabase(page, BOOKS);
    const panel = await openPanel(page, "Filter");
    const add = panel.getByRole("button", { name: "Tambah filter" });
    await add.click();
    // Belum ada pembandingnya, jadi belum menyaring.
    await expect(panel.getByText("Isi nilainya agar filter ini berlaku.")).toBeVisible();
    await expectColumn(page, 0, ["Kosmos", "Bumi Manusia", "Laskar Pelangi", "1984"]);
    await panel.getByLabel("Nilai").fill("A");
    await expectColumn(page, 0, ["Bumi Manusia", "Laskar Pelangi"]);

    await add.click();
    await panel.getByLabel("Kolom").nth(1).selectOption("Harga");
    await panel.getByLabel("Syarat").nth(1).selectOption("kurang dari");
    await panel.getByLabel("Nilai").nth(1).fill("banyak");
    await expect(panel.getByText("Isi dengan angka")).toBeVisible();
    await expectColumn(page, 0, ["Bumi Manusia", "Laskar Pelangi"]);
    await panel.getByLabel("Nilai").nth(1).fill("50.000");
    // Escape segera setelah mengetik tidak menghilangkan ketikannya.
    await page.keyboard.press("Escape");
    await expectColumn(page, 0, ["Bumi Manusia"]);
    await expect(buttonOf(page, "Filter (2)")).toBeVisible();
    await expect(statusOf(page)).toHaveText("1 dari 4 baris cocok dengan filter.");

    await page.reload();
    await expectColumn(page, 0, ["Bumi Manusia"]);
    await openPanel(page, "Filter (2)", "Filter");
    await expect(panel.getByLabel("Nilai").nth(1)).toHaveValue("50000");
    await panel.getByRole("button", { name: "Hapus filter Judul" }).click();
    await expect(panel.getByLabel("Syarat")).toHaveCount(1);
    await panel.getByLabel("Syarat").selectOption("kosong");
    await expect(panel.getByLabel("Nilai")).toHaveCount(0);
    await closePanel(page);
    await expectColumn(page, 0, ["Laskar Pelangi"]);
  });

  test("ketikan cepat pada nilai filter tidak kehilangan huruf", async ({ page }) => {
    await seedDatabase(page, BOOKS);
    const panel = await openPanel(page, "Filter");
    await panel.getByRole("button", { name: "Tambah filter" }).click();
    await panel.getByLabel("Nilai").focus();
    await page.keyboard.type("bumi manusia");
    await expect(panel.getByLabel("Nilai")).toHaveValue("bumi manusia");
    await closePanel(page);
    await expectColumn(page, 0, ["Bumi Manusia"]);
  });

  test("baris baru mewarisi filter, atau dijelaskan bila tidak cocok", async ({
    page,
  }) => {
    await seedDatabase(page, BOOKS);
    const panel = await openPanel(page, "Filter");
    await panel.getByRole("button", { name: "Tambah filter" }).click();
    await panel.getByLabel("Kolom").selectOption("Status");
    await panel.getByRole("combobox", { name: "Nilai" }).selectOption("Belum");
    await closePanel(page);
    await expectColumn(page, 0, ["Bumi Manusia", "1984"]);
    await buttonOf(page, "Tambah baris").click();
    await expect(page.locator("#cell-editor")).toBeFocused();
    await page.keyboard.type("Baru");
    await page.keyboard.press("Enter");
    await expectColumn(page, 0, ["Bumi Manusia", "1984", "Baru"]);
    await expectColumn(page, 2, ["Belum", "Belum", "Belum"]);

    await openPanel(page, "Filter (1)", "Filter");
    await panel.getByLabel("Syarat").selectOption("tidak kosong");
    await panel.getByLabel("Kolom").selectOption("Harga");
    await panel.getByLabel("Syarat").selectOption("lebih dari");
    await panel.getByLabel("Nilai").fill("10");
    await closePanel(page);
    await buttonOf(page, "Tambah baris").click();
    await expect(page.getByRole("region", { name: "Notifikasi" })).toContainText(
      "Baris baru ditambahkan, tetapi tidak cocok dengan filter yang aktif.",
    );
    await expect(statusOf(page)).toHaveText("3 dari 6 baris cocok dengan filter.");
  });
});

test("layar sempit tidak meluber di halaman, form, dan panel", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await seedDatabase(page, {
    ...BOOKS,
    name: "Daftar buku yang namanya panjang sekali untuk layar kecil",
  });
  // Ikut menghitung dialog yang sedang terbuka.
  const expectFits = async () => {
    expect(await overflowOf(page)).toBe(0);
  };
  await expectFits();
  await chooseColumnAction(page, "Genre", "Ubah kolom…");
  await expect(page.getByRole("textbox", { name: "Pilihan 3" })).toBeVisible();
  await expectFits();
  await buttonOf(page, "Batal").click();

  await openPanel(page, "Filter");
  await page.getByRole("button", { name: "Tambah filter" }).click();
  await expect(page.getByLabel("Nilai")).toBeVisible();
  await expectFits();
  await closePanel(page);
  await openPanel(page, "Urutkan");
  await page.getByRole("button", { name: "Tambah urutan" }).click();
  await expect(page.getByLabel("Arah")).toBeVisible();
  await expectFits();
  await closePanel(page);
  await openPanel(page, "Atur kolom");
  await expectFits();
  await closePanel(page);

  await cellAt(page, 0, 3).click();
  await expect(dialogOf(page, "Genre")).toBeVisible();
  await expectFits();
});
