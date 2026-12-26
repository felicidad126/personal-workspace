import { expect, type Page } from "@playwright/test";
import {
  addTasks,
  breakSaving,
  cellAt,
  createNote,
  createProject,
  editorOf,
  expectSaved,
  expectTasks,
  headingOf,
  openTasks,
  overflowOf,
  PNG,
  readStore,
  seedDatabase,
  contentsOf,
  expectToast,
  test,
} from "./support";

const STORES = [
  "workspaces",
  "pages",
  "tasks",
  "projects",
  "databases",
  "databaseRecords",
  "databaseViews",
  "attachments",
  "revisions",
  "settings",
];

/** Seluruh isi database selain metadata; isi lampiran dibaca sebagai teks base64. */
const dump = async (page: Page) => ({
  records: await Promise.all(STORES.map((store) => readStore(page, store))),
  files: await page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open("personal-workspace-db");
        open.onsuccess = () => {
          const rows = open.result
            .transaction("attachmentBlobs")
            .objectStore("attachmentBlobs")
            .getAll();
          rows.onsuccess = () => {
            open.result.close();
            const files = rows.result as { id: string; blob: Blob }[];
            Promise.all(
              files.map(async ({ id, blob }) => ({
                id,
                type: blob.type,
                bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
              })),
            ).then(resolve, reject);
          };
        };
      }),
  ),
});

const openSettings = async (page: Page) => {
  await page.goto("/#/settings");
  await expect(headingOf(page)).toHaveText("Pengaturan");
};

const sectionOf = (page: Page) => page.locator('[data-section="backup"]');

async function download(page: Page, click: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent("download"), click()]);
  return { name: file.suggestedFilename(), buffer: await contentsOf(file) };
}

const createBackup = async (page: Page) => {
  await openSettings(page);
  return download(page, () =>
    sectionOf(page).getByRole("button", { name: "Buat backup" }).click(),
  );
};

const chooseBackup = (page: Page, buffer: Buffer) =>
  sectionOf(page)
    .locator("input[type=file]")
    .setInputFiles({ name: "backup.zip", mimeType: "application/zip", buffer });

const dialogOf = (page: Page) => page.getByRole("dialog");

/** Menulis langsung ke satu store, seperti data yang sudah lama ada. */
const putRow = (page: Page, store: string, row: unknown) =>
  page.evaluate(
    ([name, value]) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("personal-workspace-db");
        open.onsuccess = () => {
          const tx = open.result.transaction(name, "readwrite");
          tx.objectStore(name).put(value);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    [store, row] as const,
  );

const DAY_MS = 24 * 60 * 60 * 1000;

test("backup dipulihkan utuh di profil browser kosong", async ({ page, openProfile }) => {
  await createProject(page, "Renovasi");
  await seedDatabase(page, {
    name: "Belanja",
    columns: [{ name: "Harga", type: "number" }],
    rows: [[12500], [7]],
  });
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  await createNote(page, "Rencana dapur");
  await page.keyboard.type("Ukur dinding");
  await page.locator('input[type="file"]').setInputFiles(PNG);
  await expect(editorOf(page).locator("img")).toBeVisible();
  await expectSaved(page);
  await openSettings(page);
  await page.getByRole("radio", { name: "Gelap" }).check();
  const noteUrl = `/#/notes/${((await readStore(page, "pages")) as { id: string }[])[0]?.id ?? ""}`;

  const { name, buffer } = await createBackup(page);

  expect(name).toMatch(/^personal-workspace-\d{4}-\d\d-\d\d-\d{4}\.zip$/);
  await expect(sectionOf(page)).toContainText(`“${name}”`);
  const expected = await dump(page);

  const other = await (await openProfile()).newPage();
  await other.goto(new URL(page.url()).origin);
  await openSettings(other);
  await chooseBackup(other, buffer);
  await expect(dialogOf(other).getByRole("row", { name: "Catatan 1 0" })).toBeVisible();
  await dialogOf(other).getByRole("button", { name: "Pulihkan data" }).click();

  await expect(dialogOf(other)).toContainText(
    "1 catatan, 1 tugas, 1 project, 1 database, 2 baris database, 1 lampiran",
  );
  await expect(dialogOf(other)).toContainText("Tidak ada masalah");
  expect(await dump(other)).toEqual(expected);
  await dialogOf(other).getByRole("button", { name: "Selesai" }).click();
  await expect(other.getByRole("radio", { name: "Gelap" })).toBeChecked();

  await other.goto(noteUrl);
  const image = editorOf(other).locator("img");
  await expect
    .poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBe(1);
  await other.goto("/#/search?q=dinding");
  await expect(
    other.getByRole("main").getByRole("link", { name: /Rencana dapur/ }),
  ).toBeVisible();
});

test("data yang ada diganti di semua tab, setelah boleh dibackup dulu", async ({
  page,
  context,
}) => {
  await openTasks(page);
  await addTasks(page, ["Dari backup"]);
  const { buffer } = await createBackup(page);
  await openTasks(page);
  await addTasks(page, ["Sesudah backup"]);
  const other = await context.newPage();
  await openTasks(other);
  await expectTasks(other, ["Dari backup", "Sesudah backup"]);

  await openSettings(page);
  await chooseBackup(page, buffer);
  const dialog = dialogOf(page);
  await expect(dialog.getByRole("row", { name: "Tugas 1 2" })).toBeVisible();
  const before = await download(page, () =>
    dialog.getByRole("button", { name: "Backup data saat ini dulu" }).click(),
  );
  await expect(dialog).toContainText(before.name);
  await dialog.getByRole("button", { name: "Ganti semua data" }).click();

  await expect(dialog.getByRole("heading")).toHaveText("Backup dipulihkan");
  await expectTasks(other, ["Dari backup"]);
  await expect(dialogOf(other)).toBeHidden();
  await dialog.getByRole("button", { name: "Selesai" }).click();

  await chooseBackup(page, before.buffer);
  await dialogOf(page).getByRole("button", { name: "Ganti semua data" }).click();
  await expect(dialogOf(page)).toContainText("2 tugas");
});

test("membatalkan pemulihan tidak mengubah apa pun", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const { buffer } = await createBackup(page);
  await openTasks(page);
  await addTasks(page, ["Pasang ubin"]);
  await openSettings(page);
  const before = await dump(page);

  await chooseBackup(page, buffer);
  await dialogOf(page).getByRole("button", { name: "Batal" }).click();
  await expect(dialogOf(page)).toBeHidden();
  await chooseBackup(page, buffer);
  await expect(dialogOf(page).getByRole("row", { name: "Tugas 1 2" })).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(dialogOf(page)).toBeHidden();
  expect(await dump(page)).toEqual(before);
});

test("file yang rusak ditolak sebelum data berubah", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const { buffer } = await createBackup(page);
  const before = await dump(page);

  await chooseBackup(page, buffer.subarray(0, buffer.length - 40));
  await expect(dialogOf(page)).toContainText("File backup ini rusak");
  await expect(dialogOf(page)).toContainText("Data di perangkat ini tidak berubah");
  await dialogOf(page).getByRole("button", { name: "Tutup" }).click();

  await chooseBackup(page, Buffer.from("bukan zip"));
  await expect(dialogOf(page)).toContainText("bukan backup Personal Workspace");
  expect(await dump(page)).toEqual(before);
});

test.describe("pemulihan yang gagal di tengah", () => {
  const prepare = async (page: Page) => {
    await createNote(page, "Bergambar");
    await page.locator('input[type="file"]').setInputFiles(PNG);
    await expect(editorOf(page).locator("img")).toBeVisible();
    await expectSaved(page);
    await openTasks(page);
    await addTasks(page, ["Dari backup"]);
    return (await createBackup(page)).buffer;
  };

  test("membiarkan data lama utuh bila penyimpanan penuh", async ({ page }) => {
    const buffer = await prepare(page);
    await openTasks(page);
    await addTasks(page, ["Sesudah backup"]);
    await openSettings(page);
    const before = await dump(page);

    await chooseBackup(page, buffer);
    await breakSaving(page, "projects", "QuotaExceededError");
    await breakSaving(page, "tasks", "QuotaExceededError");
    await dialogOf(page).getByRole("button", { name: "Ganti semua data" }).click();

    await expect(dialogOf(page).getByRole("heading")).toHaveText(
      "Backup tidak dipulihkan",
    );
    await expect(dialogOf(page)).toContainText("Penyimpanan perangkat penuh");
    await page.reload();
    await expect(headingOf(page)).toHaveText("Pengaturan");
    expect(await dump(page)).toEqual(before);
  });

  test("membersihkan sisanya bila aplikasi ditutup sebelum selesai", async ({
    page,
    openProfile,
  }) => {
    const buffer = await prepare(page);
    const other = await (await openProfile()).newPage();
    await other.goto(new URL(page.url()).origin);
    await openTasks(other);
    await addTasks(other, ["Data lama"]);
    await openSettings(other);
    const before = await dump(other);
    await chooseBackup(other, buffer);
    await expect(dialogOf(other).getByRole("button", { name: "Ganti" })).toBeVisible();
    // Lampirannya tertulis, tetapi pembacaan ulangnya tidak pernah selesai.
    await other.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `call`
      const { add } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.add = function (this: IDBObjectStore, value: unknown) {
        if (this.name === "attachmentBlobs") {
          Blob.prototype.arrayBuffer = () => new Promise(() => undefined);
        }
        return add.call(this, value);
      };
    });
    await dialogOf(other).getByRole("button", { name: "Ganti semua data" }).click();
    await expect.poll(() => readStore(other, "attachmentBlobs")).toHaveLength(1);
    await other.keyboard.press("Escape");
    await expect(dialogOf(other).getByRole("heading")).toHaveText("Memulihkan backup");

    await other.reload();

    await expect(headingOf(other)).toHaveText("Pengaturan");
    await expect.poll(() => readStore(other, "attachmentBlobs")).toHaveLength(0);
    expect(await dump(other)).toEqual(before);
  });
});

test("mengingatkan saat backup sudah lama", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const lastBackupAt = Date.now() - 20 * DAY_MS;
  await putRow(page, "metadata", {
    key: "lastBackupAt",
    value: lastBackupAt,
    updatedAt: 1,
  });
  await page.reload();
  const banner = page.locator(".banner");
  await expect(banner).toContainText("Backup terakhir 20 hari lalu");

  await banner.getByRole("button", { name: "Besok saja" }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(headingOf(page)).toHaveText("Tugas");
  await expect(banner).toBeHidden();

  await putRow(page, "metadata", {
    key: "backupReminderSnoozedUntil",
    value: 0,
    updatedAt: 1,
  });
  await page.reload();
  await putRow(page, "tasks", { id: crypto.randomUUID(), title: "Rusak" });
  await download(page, () => banner.getByRole("button", { name: "Buat backup" }).click());
  await expect(banner).toBeHidden();
  await expectToast(page, "1 data rusak tidak ikut");

  await putRow(page, "metadata", {
    key: "lastBackupAt",
    value: lastBackupAt,
    updatedAt: 1,
  });
  await openSettings(page);
  await page.reload();
  await expect(banner).toBeVisible();
  await page.getByLabel("Ingatkan untuk membuat backup").selectOption("Jangan ingatkan");
  await expect(banner).toBeHidden();
});

test("menemukan tautan yang rusak dan melepasnya setelah disetujui", async ({ page }) => {
  await openTasks(page);
  await addTasks(page, ["Beli cat"]);
  const [task] = (await readStore(page, "tasks")) as { id: string }[];
  await putRow(page, "tasks", { ...task, projectId: crypto.randomUUID() });
  await openSettings(page);
  const section = sectionOf(page);

  await section.getByRole("button", { name: "Periksa keutuhan data" }).click();
  await expect(section).toContainText("1 tautan ke data yang sudah tidak ada");
  await section.getByRole("button", { name: "Lepas tautan yang rusak" }).click();

  await expect(section).toContainText("Tidak ada masalah");
  const [repaired] = await readStore(page, "tasks");
  expect(repaired).not.toHaveProperty("projectId");
  expect(repaired).toMatchObject({ id: task?.id, title: "Beli cat" });
});

test("data berbahaya dari backup tidak dapat menjalankan kode", async ({ page }) => {
  await seedDatabase(page, {
    name: "Tautan",
    columns: [{ name: "Alamat", type: "url" }],
    rows: [["https://contoh.id"]],
  });
  await createNote(page, "Jebakan");
  await expectSaved(page);
  const [note] = (await readStore(page, "pages")) as { id: string }[];
  const [record] = (await readStore(page, "databaseRecords")) as {
    databaseId: string;
    values: Record<string, unknown>;
  }[];
  if (!note || !record) throw new Error("Contoh tidak lengkap");
  const attack = "javascript:document.title='diretas'";
  const link = { type: "link", attrs: { href: attack } };
  const image = `<img src=x onerror="document.title='diretas'">`;
  const paragraph = {
    type: "paragraph",
    content: [
      { type: "text", text: "Klik saya", marks: [link] },
      { type: "text", text: image },
    ],
  };
  await openSettings(page);
  await putRow(page, "pages", {
    ...note,
    content: { type: "doc", content: [paragraph] },
  });
  const values = Object.fromEntries(Object.keys(record.values).map((id) => [id, attack]));
  await putRow(page, "databaseRecords", { ...record, values });
  const { buffer } = await createBackup(page);
  await chooseBackup(page, buffer);
  await dialogOf(page).getByRole("button", { name: "Ganti semua data" }).click();
  await dialogOf(page).getByRole("button", { name: "Selesai" }).click();

  await page.goto(`/#/notes/${note.id}`);
  await expect(editorOf(page)).toContainText(`Klik saya${image}`);
  // Klik menampilkan alamat tautannya di toolbar mengambang.
  await editorOf(page).getByText("Klik saya").click();
  await expect(page.locator(".bubble-link")).toHaveText(attack);
  await page.locator(".bubble-link").click();
  await expect(page.locator('a[href^="javascript"], img[src="x"]')).toHaveCount(0);
  await page.goto(`/#/databases/${record.databaseId}`);
  await expect(headingOf(page)).toHaveText("Tautan");
  await expect(cellAt(page, 0, 0)).toBeVisible();
  await expect(page.locator('a[href^="javascript"]')).toHaveCount(0);
  await expect(page).not.toHaveTitle(/diretas/);
});

for (const [name, viewport, colorScheme] of [
  ["ponsel", { width: 360, height: 740 }, "dark"],
  ["desktop", { width: 1280, height: 800 }, "light"],
] as const) {
  test(`dialog pemulihan muat dan dapat dipakai dengan keyboard di ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme });
    await openTasks(page);
    await addTasks(page, ["Beli cat"]);
    const { buffer } = await createBackup(page);
    expect(await overflowOf(page)).toBe(0);
    await chooseBackup(page, buffer);

    const dialog = dialogOf(page);
    await expect(dialog.getByRole("heading")).toHaveText("Pulihkan backup ini?");
    await expect(dialog.getByRole("heading")).toBeFocused();
    expect(await overflowOf(page)).toBe(0);
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Backup data" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Batal" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");

    await expect(dialog.getByRole("button", { name: "Selesai" })).toBeFocused();
    expect(await overflowOf(page)).toBe(0);
  });
}
