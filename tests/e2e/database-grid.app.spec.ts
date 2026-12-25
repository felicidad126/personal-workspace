import { expect, type Page } from "@playwright/test";
import type { DatabaseRecord } from "@/modules/databases/model/database-record";
import {
  breakSaving,
  cellAt,
  chooseColumnAction,
  chooseFromMenu,
  columnButton,
  expectColumn,
  expectColumns,
  headingOf,
  readStore,
  restoreSaving,
  seedDatabase,
  test,
} from "./support";

const STOCK = {
  name: "Stok",
  columns: [
    { name: "Barang", type: "text" },
    { name: "Jumlah", type: "number" },
    { name: "Ada", type: "checkbox" },
    { name: "Label", type: "multi_select", options: ["Dapur", "Gudang"] },
    { name: "Toko", type: "url" },
  ],
  rows: [
    ["Panci", 2, true, ["Dapur"], "https://contoh.id/panci"],
    ["Paku", 1500, undefined, ["Gudang"], undefined],
    ["Lampu", undefined, undefined, undefined, undefined],
  ],
};

const editorOf = (page: Page) => page.locator("#cell-editor");
const toastOf = (page: Page) => page.getByRole("region", { name: "Notifikasi" });

/** Nilai satu kolom di database, menurut urutan baris. */
async function stored(page: Page, name: string): Promise<unknown[]> {
  const databases = (await readStore(page, "databases")) as {
    properties: { id: string; name: string }[];
  }[];
  const id =
    databases[0]?.properties.find((property) => property.name === name)?.id ?? "";
  const records = (await readStore(page, "databaseRecords")) as DatabaseRecord[];
  return records.sort((a, b) => a.position - b.position).map(({ values }) => values[id]);
}

const expectStored = (page: Page, name: string, values: unknown[]): Promise<void> =>
  expect.poll(() => stored(page, name)).toEqual(values);

test("ketujuh tipe kolom ditambahkan, diisi, dan bertahan setelah refresh", async ({
  page,
  browserName,
}) => {
  await seedDatabase(page, {
    name: "Lengkap",
    columns: [{ name: "Teks", type: "text" }],
    rows: [],
  });
  const types = {
    Angka: "Angka",
    Centang: "Kotak centang",
    Tanggal: "Tanggal",
    Pilihan: "Satu pilihan",
    Label: "Beberapa pilihan",
    Tautan: "Alamat web",
  };
  for (const [name, type] of Object.entries(types)) {
    await page.getByRole("button", { name: "Tambah kolom" }).click();
    const dialog = page.getByRole("dialog", { name: "Kolom baru" });
    await dialog.getByRole("textbox", { name: "Nama" }).fill(name);
    await dialog.getByLabel("Tipe").selectOption(type);
    if (type.includes("pilihan")) {
      await dialog.getByRole("textbox", { name: "Pilihan 1" }).fill("Satu");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Dua");
    }
    await dialog.getByRole("button", { name: "Tambah kolom" }).click();
    await expect(dialog).toBeHidden();
  }
  await expectColumns(page, ["Teks", ...Object.keys(types)]);

  await page.getByRole("button", { name: "Tambah baris" }).click();
  await expect(editorOf(page)).toBeFocused();
  await page.keyboard.type("Contoh");
  await page.keyboard.press("Tab");
  await expect(cellAt(page, 0, 1)).toBeFocused();
  await page.keyboard.type("1.250,5");
  await page.keyboard.press("Enter");
  await cellAt(page, 0, 2).getByRole("checkbox").check();
  await cellAt(page, 0, 3).click();
  await editorOf(page).fill("2030-02-28");
  await page.keyboard.press("Enter");
  // Enter pertama memilih di daftar yang terbuka, Enter kedua menyimpan.
  await cellAt(page, 0, 4).click();
  if (browserName === "chromium") {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  } else {
    // Daftar pilihannya milik browser, di luar jangkauan keyboard Playwright.
    await editorOf(page).selectOption("Dua");
  }
  await expect(editorOf(page)).toHaveValue("Dua");
  await page.keyboard.press("Enter");
  await cellAt(page, 0, 5).click();
  await page.getByRole("checkbox", { name: "Satu" }).check();
  await page.getByRole("checkbox", { name: "Dua" }).check();
  await page.getByRole("button", { name: "Simpan pilihan" }).click();
  await cellAt(page, 0, 6).click();
  await editorOf(page).fill("contoh.id/a");
  await page.keyboard.press("Enter");
  await expect(cellAt(page, 0, 6)).toHaveText("contoh.id/a");

  await expectStored(page, "Tautan", ["https://contoh.id/a"]);
  await page.reload();
  await expect(cellAt(page, 0, 0)).toHaveText("Contoh");
  await expect(cellAt(page, 0, 1)).toHaveText("1.250,5");
  await expect(cellAt(page, 0, 2).getByRole("checkbox")).toBeChecked();
  await expect(cellAt(page, 0, 4)).toHaveText("Dua");
  await expect(cellAt(page, 0, 5).locator(".chip")).toHaveText(["Satu", "Dua"]);
  await expectStored(page, "Angka", [1250.5]);
  await expectStored(page, "Centang", [true]);
  await expectStored(page, "Pilihan", ["Dua"]);
  await expectStored(page, "Label", [["Satu", "Dua"]]);
  await expectStored(page, "Tanggal", [Date.UTC(2030, 1, 28)]);
  await expect(cellAt(page, 0, 3)).toHaveText("28 Feb 2030");
});

// Safari memiliki isian tanggal per bagian, tetapi WebKit untuk Linux tidak.
const NO_DATE_TYPING = "WebKit untuk Linux tidak mengenali ketikan tanggal";

for (const key of ["Enter", "F2"]) {
  test(`tanggal dapat diketik setelah sel dibuka dengan ${key}`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "webkit", NO_DATE_TYPING);
    await seedDatabase(page, {
      name: "Jadwal",
      columns: [
        { name: "Tanggal", type: "date" },
        { name: "Acara", type: "text" },
      ],
      rows: [[undefined, "Rapat"]],
    });
    await cellAt(page, 0, 0).focus();
    await page.keyboard.press(key);
    await expect(editorOf(page)).toBeFocused();
    // Urutan bagian tanggal mengikuti bahasa browser, yaitu en-US.
    await page.keyboard.type("02282030");
    await expect(editorOf(page)).toHaveValue("2030-02-28");
    await page.keyboard.press("Enter");
    await expect(cellAt(page, 0, 0)).toHaveText("28 Feb 2030");
    await expectStored(page, "Tanggal", [Date.UTC(2030, 1, 28)]);
  });
}

test("nilai tidak valid tetap di editor dengan penjelasan", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await cellAt(page, 0, 1).click();
  await editorOf(page).fill("dua");
  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toBeFocused();
  await expect(editorOf(page)).toHaveValue("dua");
  await expect(editorOf(page)).toHaveAttribute("aria-invalid", "true");
  await expect(editorOf(page)).toHaveAccessibleDescription(
    "Isi dengan angka, misalnya 1250 atau 12,5.",
  );
  await page.keyboard.press("Tab");
  await expect(editorOf(page)).toBeFocused();
  await editorOf(page).fill("12");
  await page.keyboard.press("Enter");
  await expect(cellAt(page, 0, 1)).toHaveText("12");
  await expect(cellAt(page, 0, 1)).toBeFocused();
  await expectStored(page, "Jumlah", [12, 1500, undefined]);
});

test("nilai tidak valid yang ditinggalkan disebutkan dan nilai lama tetap", async ({
  page,
}) => {
  await seedDatabase(page, STOCK);
  await cellAt(page, 1, 1).click();
  await editorOf(page).fill("banyak");
  await cellAt(page, 0, 0).click();
  await expect(toastOf(page)).toContainText(
    "Isi baru “banyak” untuk kolom “Jumlah” tidak disimpan. Isi dengan angka",
  );
  await expect(cellAt(page, 1, 1)).toHaveText("1.500");
  // Klik yang sama tetap membuka sel tujuannya.
  await expect(editorOf(page)).toHaveValue("Panci");
  await expectStored(page, "Jumlah", [2, 1500, undefined]);
});

test("tabel adalah satu perhentian Tab yang dijelajahi dengan panah", async ({
  page,
}) => {
  await seedDatabase(page, {
    ...STOCK,
    rows: Array.from({ length: 30 }, (_, index) => [`Barang ${index}`, index]),
  });
  // Tanpa elemen sesudah tabel, Tab berikutnya pindah ke bilah browser.
  await page.evaluate(() => {
    const after = document.createElement("button");
    after.textContent = "Sesudah tabel";
    document.body.append(after);
  });
  await page.getByRole("button", { name: "Atur kolom" }).focus();
  await page.keyboard.press("Tab");
  await expect(cellAt(page, 0, 0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sesudah tabel" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(cellAt(page, 0, 0)).toBeFocused();

  const press = async (key: string, target: ReturnType<typeof cellAt>) => {
    await page.keyboard.press(key);
    await expect(target).toBeFocused();
  };
  const check = (row: number) => cellAt(page, row, 2).getByRole("checkbox");
  await press("ArrowDown", cellAt(page, 1, 0));
  await press("ArrowRight", cellAt(page, 1, 1));
  await press("ArrowRight", check(1));
  await press("ArrowDown", check(2));
  await press("End", cellAt(page, 2, 4));
  await press("ArrowRight", cellAt(page, 2, 4));
  await press("PageDown", cellAt(page, 12, 4));
  await press("PageUp", cellAt(page, 2, 4));
  await press("Home", page.locator("[data-row]").nth(2).getByRole("button"));
  await press("Control+End", cellAt(page, 29, 4));
  await press("Control+Home", page.locator(".data-table thead th").first());
  await press("ArrowRight", columnButton(page, "Barang"));
  await press("ArrowDown", cellAt(page, 0, 0));
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Sel terakhir yang difokuskan menjadi pintu masuk berikutnya.
  await press("ArrowRight", cellAt(page, 0, 1));
  await page.keyboard.press("Shift+Tab");
  await press("Tab", cellAt(page, 0, 1));
  await expect(page.locator('.data-table [tabindex="0"]')).toHaveCount(1);
});

test("sel yang difokuskan tidak tertutup judul dan kolom pertama", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  await seedDatabase(page, {
    ...STOCK,
    rows: Array.from({ length: 40 }, (_, index) => [`Barang ${index}`, index]),
  });
  const isCovered = () =>
    page.evaluate(() => {
      const cell = document.activeElement?.closest("td, th");
      if (!cell) return true;
      const { left, top, height } = cell.getBoundingClientRect();
      const hit = document.elementFromPoint(left + 4, top + height / 2);
      return !hit || !cell.contains(hit);
    });
  await cellAt(page, 0, 0).focus();
  await page.keyboard.press("Control+End");
  expect(await isCovered()).toBe(false);
  for (let step = 0; step < 3; step++) {
    await page.keyboard.press("ArrowLeft");
    expect(await isCovered()).toBe(false);
  }
  for (let step = 0; step < 30; step++) await page.keyboard.press("ArrowUp");
  expect(await isCovered()).toBe(false);
});

test("mengetik, Enter, F2, Escape, Tab, dan Delete mengedit sel", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await cellAt(page, 2, 1).focus();
  // Tanpa menunggu editor muncul, tidak ada karakter yang hilang.
  await page.keyboard.type("1250");
  await page.keyboard.press("Enter");
  await expect(cellAt(page, 2, 1)).toHaveText("1.250");
  await expect(cellAt(page, 2, 1)).toBeFocused();
  await expectStored(page, "Jumlah", [2, 1500, 1250]);
  await expect(cellAt(page, 2, 1)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toHaveValue("1250");
  await page.keyboard.type("0");
  await page.keyboard.press("Escape");
  await expect(editorOf(page)).toHaveCount(0);
  await expect(cellAt(page, 2, 1)).toHaveText("1.250");
  await expect(cellAt(page, 2, 1)).toBeFocused();

  await page.keyboard.press("F2");
  await page.keyboard.type("0");
  await page.keyboard.press("Shift+Tab");
  await expect(cellAt(page, 2, 0)).toBeFocused();
  await expect(cellAt(page, 2, 1)).toHaveText("12.500");

  await page.keyboard.press("Enter");
  await page.keyboard.type(" meja");
  await page.keyboard.press("Tab");
  await expect(cellAt(page, 2, 1)).toBeFocused();
  await expect(cellAt(page, 2, 0)).toHaveText("Lampu meja");
  await page.keyboard.press("Delete");
  await expect(cellAt(page, 2, 1)).toHaveText("");
  await expectStored(page, "Jumlah", [2, 1500, undefined]);
  await expect(cellAt(page, 2, 1)).toBeFocused();
});

test("Tab dari editor melewati kotak centang dan pindah baris", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await cellAt(page, 0, 1).click();
  await page.keyboard.press("Tab");
  await expect(cellAt(page, 0, 2).getByRole("checkbox")).toBeFocused();
  await cellAt(page, 1, 4).click();
  await page.keyboard.type("contoh.id");
  await page.keyboard.press("Tab");
  await expect(cellAt(page, 2, 0)).toBeFocused();
  await expect(cellAt(page, 1, 4)).toHaveText("contoh.id");
});

test("kotak centang diubah dengan Spasi, Enter, dan klik", async ({ page }) => {
  await seedDatabase(page, STOCK);
  const checkbox = cellAt(page, 1, 2).getByRole("checkbox", { name: "Ada" });
  await checkbox.focus();
  await page.keyboard.press("Space");
  await expect(checkbox).toBeChecked();
  await expectStored(page, "Ada", [true, true, undefined]);
  await page.keyboard.press("Enter");
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toBeFocused();
  // Tidak dicentang disimpan sebagai kosong.
  await expectStored(page, "Ada", [true, undefined, undefined]);
  await cellAt(page, 0, 2).click();
  await expectStored(page, "Ada", [undefined, undefined, undefined]);
});

test("menu kolom dan dialog pilihan mengembalikan fokus ke selnya", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await columnButton(page, "Jumlah").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Ubah kolom…" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Urutkan naik" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(columnButton(page, "Jumlah")).toBeFocused();

  await cellAt(page, 0, 3).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Label" });
  await expect(dialog.getByRole("checkbox", { name: "Dapur" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(cellAt(page, 0, 3)).toBeFocused();
  await expect(cellAt(page, 0, 3)).toHaveText("Dapur");

  await page.keyboard.press("Enter");
  await dialog.getByRole("checkbox", { name: "Gudang" }).check();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(cellAt(page, 0, 3).locator(".chip")).toHaveText(["Dapur", "Gudang"]);
  await expect(cellAt(page, 0, 3)).toBeFocused();
});

test("baris ditambahkan, dipindah, dan dihapus", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await page.getByRole("button", { name: "Tambah baris" }).click();
  await expect(editorOf(page)).toBeFocused();
  await page.keyboard.type("Sapu");
  await page.keyboard.press("Enter");
  await expectColumn(page, 0, ["Panci", "Paku", "Lampu", "Sapu"]);

  await chooseFromMenu(page, "Tindakan untuk “Sapu”", "Pindah ke atas");
  await expectColumn(page, 0, ["Panci", "Paku", "Sapu", "Lampu"]);
  await expect(page.getByRole("button", { name: "Tindakan untuk “Sapu”" })).toBeFocused();
  await chooseFromMenu(page, "Tindakan untuk “Panci”", "Pindah ke bawah");
  await expectColumn(page, 0, ["Paku", "Panci", "Sapu", "Lampu"]);
  await page.reload();
  await expectColumn(page, 0, ["Paku", "Panci", "Sapu", "Lampu"]);

  await chooseColumnAction(page, "Barang", "Urutkan naik");
  await expectColumn(page, 0, ["Lampu", "Paku", "Panci", "Sapu"]);
  await page.getByRole("button", { name: "Tindakan untuk “Paku”" }).click();
  for (const name of ["Pindah ke atas", "Pindah ke bawah"]) {
    await expect(page.getByRole("menuitem", { name })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  await page.getByRole("menuitem", { name: "Hapus baris…" }).click();
  const dialog = page.getByRole("dialog", { name: "Hapus baris ini?" });
  await expect(dialog).toContainText("“Paku” beserta semua isinya");
  await dialog.getByRole("button", { name: "Batal" }).click();
  await expectColumn(page, 0, ["Lampu", "Paku", "Panci", "Sapu"]);
  await chooseFromMenu(page, "Tindakan untuk “Paku”", "Hapus baris…");
  await dialog.getByRole("button", { name: "Hapus baris" }).click();
  await expectColumn(page, 0, ["Lampu", "Panci", "Sapu"]);
  await expect(page.locator(".data-table :focus")).toHaveCount(1);
  expect(await readStore(page, "databaseRecords")).toHaveLength(3);
});

test("ketikan yang gagal disimpan tidak hilang", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await breakSaving(page, "databaseRecords");
  await cellAt(page, 0, 0).click();
  await editorOf(page).fill("Panci besar");
  await page.keyboard.press("Enter");
  await expect(toastOf(page)).toContainText("Penyimpanan di perangkat ini gagal diakses");
  await expect(editorOf(page)).toHaveValue("Panci besar");
  await expect(editorOf(page)).toBeFocused();
  await expectStored(page, "Barang", ["Panci", "Paku", "Lampu"]);

  // Tanpa editor teks, nilainya cukup kembali seperti semula.
  await page.keyboard.press("Escape");
  await expect(cellAt(page, 0, 0)).toHaveText("Panci");
  // Kegagalannya datang sebelum frame berikutnya sempat digambar.
  await page.evaluate(() => {
    window.requestAnimationFrame = (draw) =>
      window.setTimeout(() => {
        draw(performance.now());
      }, 100);
    window.cancelAnimationFrame = window.clearTimeout.bind(window);
  });
  await cellAt(page, 0, 2).getByRole("checkbox").click();
  await expect(cellAt(page, 0, 2).getByRole("checkbox")).toBeChecked();

  await cellAt(page, 0, 0).click();
  await editorOf(page).fill("Panci besar");
  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toBeFocused();
  await restoreSaving(page);
  await page.keyboard.press("Enter");
  await expect(cellAt(page, 0, 0)).toHaveText("Panci besar");
  await expectStored(page, "Barang", ["Panci besar", "Paku", "Lampu"]);
});

test("perubahan di tab lain muncul tanpa mengganggu sel yang diedit", async ({
  page,
  context,
}) => {
  const id = await seedDatabase(page, STOCK);
  const other = await context.newPage();
  await other.goto(`/#/databases/${id}`);
  await cellAt(page, 0, 0).click();
  await editorOf(page).fill("Panci kecil");

  await cellAt(other, 1, 0).click();
  await editorOf(other).fill("Paku beton");
  await other.keyboard.press("Enter");
  await expect(cellAt(page, 1, 0)).toHaveText("Paku beton");
  await expect(editorOf(page)).toHaveValue("Panci kecil");
  await editorOf(page).press("Enter");
  await expect(cellAt(other, 0, 0)).toHaveText("Panci kecil");
  await expect(cellAt(other, 1, 0)).toHaveText("Paku beton");
});

test("kolom atau baris yang dihapus di tab lain saat diedit tidak merusak tabel", async ({
  page,
  context,
}) => {
  const id = await seedDatabase(page, STOCK);
  const other = await context.newPage();
  await other.goto(`/#/databases/${id}`);
  await cellAt(page, 0, 1).click();
  await editorOf(page).fill("99");
  await chooseColumnAction(other, "Jumlah", "Hapus kolom…");
  await other.getByRole("button", { name: "Hapus kolom" }).click();
  await expectColumns(page, ["Barang", "Ada", "Label", "Toko"]);
  await expect(editorOf(page)).toHaveCount(0);
  await expect(toastOf(page)).toContainText("Sel “Jumlah” yang sedang Anda isi");

  await cellAt(page, 1, 0).click();
  await expect(editorOf(page)).toHaveValue("Paku");
  await editorOf(page).fill("Paku payung");
  await chooseFromMenu(other, "Tindakan untuk “Paku”", "Hapus baris…");
  await other.getByRole("button", { name: "Hapus baris" }).click();
  await expectColumn(page, 0, ["Panci", "Lampu"]);
  await expect(toastOf(page)).toContainText("Sel “Barang” yang sedang Anda isi");

  await cellAt(page, 1, 0).click();
  await editorOf(page).fill("Lampu meja");
  await page.keyboard.press("Enter");
  await expectColumn(page, 0, ["Panci", "Lampu meja"]);
});

test("tautan dibuka di tab baru tanpa akses ke aplikasi", async ({ page, context }) => {
  await context.route("https://contoh.id/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Toko" }),
  );
  await seedDatabase(page, STOCK);
  const link = cellAt(page, 0, 4).getByRole("link");
  await expect(link).toHaveText("contoh.id/panci");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const opened = context.waitForEvent("page");
  await link.click();
  await expect(await opened).toHaveURL("https://contoh.id/panci");
  await expect(editorOf(page)).toHaveCount(0);

  await cellAt(page, 0, 4).focus();
  const openedAgain = context.waitForEvent("page");
  await page.keyboard.press("Control+Enter");
  await expect(await openedAgain).toHaveURL("https://contoh.id/panci");

  await cellAt(page, 1, 4).click();
  await editorOf(page).fill("javascript:alert(1)");
  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expectStored(page, "Toko", ["https://contoh.id/panci", undefined, undefined]);
});

test("meninggalkan halaman saat sel masih diedit tetap menyimpan", async ({ page }) => {
  await seedDatabase(page, STOCK);
  await cellAt(page, 2, 0).click();
  await editorOf(page).fill("Lampu tidur");
  await page.evaluate(() => {
    location.hash = "#/databases";
  });
  await expect(headingOf(page)).toHaveText("Databases");
  await expectStored(page, "Barang", ["Panci", "Paku", "Lampu tidur"]);
});

test("sel yang difokuskan selalu tampil utuh di samping kolom dan judul yang menempel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await seedDatabase(page, STOCK);
  /** Bagian sel yang tertutup atau berada di luar wadah gulirnya, dalam piksel. */
  const hiddenPart = () =>
    page.evaluate(() => {
      const cell = document.activeElement?.closest("td, th");
      const scroller = cell?.closest(".table-scroller");
      const sticky = scroller?.querySelector("tbody th");
      if (!cell || !scroller || !sticky) return NaN;
      const box = cell.getBoundingClientRect();
      const start =
        cell === sticky
          ? scroller.getBoundingClientRect().left
          : sticky.getBoundingClientRect().right;
      const overStart = Math.max(0, start - box.left);
      const overEnd = Math.max(0, box.right - scroller.getBoundingClientRect().right);
      return Math.round(overStart + overEnd);
    });
  await cellAt(page, 0, 0).focus();
  for (const key of ["ArrowRight", "ArrowLeft"]) {
    for (let step = 1; step <= 4; step += 1) {
      await page.keyboard.press(key);
      expect(await hiddenPart(), `${key} ke-${step}`).toBeLessThanOrEqual(1);
    }
  }
  await expect(cellAt(page, 0, 0)).toBeFocused();
});
