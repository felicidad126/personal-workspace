import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./audit";
import { PASSWORD, WorkspaceServer } from "./server";
import {
  bannerOf,
  editorOf,
  expectSaved,
  fakeStorage,
  headingOf,
  mainOf,
  offerInstall,
  overflowOf,
  PNG,
  readStore,
  test as base,
  titleOf,
} from "./support";

const CLI = join(import.meta.dirname, "../../dist-cli/main.js");
const BACKUP = join(import.meta.dirname, "../fixtures/backup-v1.zip");

/** Aplikasi yang datanya disimpan `server/`, dipakai dari dua perangkat. */
const test = base.extend<{ server: WorkspaceServer; openDevice: () => Promise<Page> }>({
  // eslint-disable-next-line no-empty-pattern -- bentuk yang diwajibkan Playwright
  server: async ({}, use) => {
    const server = await WorkspaceServer.create();
    await use(server);
    await server.remove();
  },
  /** Membuka aplikasi di perangkat baru, lalu masuk. */
  openDevice: async ({ server, openProfile }, use) => {
    await use(async () => {
      const page = await (await openProfile()).newPage();
      await page.goto(server.url);
      await signIn(page);
      await expect(headingOf(page)).toHaveText("Hari ini");
      return page;
    });
  },
});

const passwordOf = (page: Page) => page.getByLabel("Kata sandi", { exact: true });

async function signIn(page: Page, password = PASSWORD): Promise<void> {
  await passwordOf(page).fill(password);
  await page.keyboard.press("Enter");
}

/** Seperti `createNote`, tetapi di alamat server ini. */
async function createNote(page: Page, server: WorkspaceServer, title: string) {
  await page.goto(`${server.url}#/notes`);
  await page.getByRole("button", { name: "Catatan baru" }).click();
  await expect(titleOf(page)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toBeFocused();
}

const paragraphs = (page: Page) => editorOf(page).locator("p");
const offlineNote = (page: Page) =>
  page.locator(".connection-note").filter({ hasText: "Tidak tersambung ke server" });
const settingsOf = async (page: Page, server: WorkspaceServer) => {
  await page.goto(`${server.url}#/settings`);
  return page.locator('[data-section="sync"]');
};

test("halaman masuk menjelaskan kegagalan, lalu mengingat perangkatnya", async ({
  server,
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(server.url);
  await expect(headingOf(page)).toHaveText("Masuk ke workspace Anda");
  await expect(passwordOf(page)).toBeFocused();
  expect(await overflowOf(page)).toBeLessThanOrEqual(0);

  await signIn(page, "bukan kata sandinya");
  await expect(page.getByText("Kata sandi salah")).toBeVisible();
  await expect(passwordOf(page)).toBeFocused();
  await expect(passwordOf(page)).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Tampilkan" }).click();
  await expect(passwordOf(page)).toHaveAttribute("type", "text");

  await signIn(page);
  await expect(headingOf(page)).toHaveText("Hari ini");
  await page.reload();
  await expect(headingOf(page)).toHaveText("Hari ini");
});

for (const [device, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["ponsel", { width: 360, height: 740 }],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`halaman masuk dan sinkronisasi lolos audit di ${device}, tema ${colorScheme}`, async ({
      server,
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize(viewport);
      await page.goto(server.url);
      await expect(headingOf(page)).toHaveText("Masuk ke workspace Anda");
      await expectAccessible(page, "masuk");
      await signIn(page, "bukan kata sandinya");
      await expect(page.getByText("Kata sandi salah")).toBeVisible();
      await expectAccessible(page, "kata sandi salah");

      await signIn(page);
      await expect(headingOf(page)).toHaveText("Hari ini");
      const section = await settingsOf(page, server);
      await expect(section).toContainText("Tersinkron");
      await expectAccessible(page, "pengaturan");
      await section.getByRole("button", { name: "Keluar dari server…" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectAccessible(page, "keluar");
      await page.keyboard.press("Escape");

      await server.setPassword("kata sandi baru");
      await section.getByRole("button", { name: "Sinkronkan sekarang" }).click();
      await expect(
        page.getByRole("button", { name: "Masuk lagi" }).first(),
      ).toBeVisible();
      await expectAccessible(page, "sesi dicabut");
    });
  }
}

test("dua perangkat menulis di catatan yang sama tanpa saling menimpa", async ({
  server,
  openDevice,
}) => {
  const [laptop, phone] = await Promise.all([openDevice(), openDevice()]);
  await createNote(laptop, server, "Resep");
  await laptop.keyboard.type("Tepung");
  await laptop.keyboard.press("Enter");
  await laptop.keyboard.type("Gula");
  // Halamannya bisa terbuka sebelum catatannya tiba.
  await phone.goto(laptop.url());
  await expect(paragraphs(phone)).toHaveText(["Tepung", "Gula"]);

  await paragraphs(phone).first().click();
  await phone.keyboard.press("End");
  await Promise.all([
    laptop.keyboard.type(" pasir", { delay: 40 }),
    phone.keyboard.type(" terigu", { delay: 40 }),
  ]);
  for (const page of [laptop, phone]) {
    await expect(paragraphs(page)).toHaveText(["Tepung terigu", "Gula pasir"]);
  }
  // Kursor tetap di tempatnya, jadi ketikan berikutnya melanjutkan kata yang sama.
  await phone.keyboard.type(" putih");
  await expect(paragraphs(laptop).first()).toHaveText("Tepung terigu putih");
  await titleOf(laptop).fill("Resep kue");
  await expect(titleOf(phone)).toHaveValue("Resep kue");
});

/** Menunggu perangkat menyadari server mati, lalu menyala lagi. */
const RECONNECT_TIMEOUT = 45_000;

test("bekerja saat server mati, lalu menyimpan kedua versi yang bentrok", async ({
  server,
  openDevice,
}) => {
  test.setTimeout(RECONNECT_TIMEOUT);
  const [laptop, phone] = await Promise.all([openDevice(), openDevice()]);
  await createNote(laptop, server, "Rencana");
  await laptop.keyboard.type("awal");
  await phone.goto(laptop.url());
  await expect(editorOf(phone)).toHaveText("awal");

  await server.stop();
  await expect(offlineNote(phone).first()).toBeVisible({ timeout: 10_000 });
  await laptop.keyboard.type(" laptop");
  await expectSaved(laptop);
  await editorOf(phone).click();
  await phone.keyboard.press("End");
  await phone.keyboard.type(" ponsel");
  await expectSaved(phone);
  await expect(offlineNote(phone).first()).toContainText("1 perubahan menunggu");

  await server.start();
  for (const page of [laptop, phone]) await page.goto(`${server.url}#/notes`);
  for (const page of [laptop, phone]) {
    const titles = mainOf(page).getByRole("link", { name: /^Rencana/ });
    await expect(titles).toHaveCount(2, { timeout: 18_000 });
    await expect(offlineNote(page)).toHaveCount(0);
  }
  const contents = (await readStore(phone, "pages")).map((row) => JSON.stringify(row));
  expect(contents.filter((text) => text.includes("awal laptop"))).toHaveLength(1);
  expect(contents.filter((text) => text.includes("awal ponsel"))).toHaveLength(1);
});

test("lampiran dari perangkat lain ikut tampil", async ({ server, openDevice }) => {
  const [laptop, phone] = await Promise.all([openDevice(), openDevice()]);
  await phone.route("**/api/attachments/*", (route) => route.abort());
  await createNote(laptop, server, "Foto");
  await laptop.locator(".note-page > input[type=file]").setInputFiles(PNG);
  await expect(editorOf(laptop).getByRole("img", { name: "titik" })).toBeVisible();
  await expectSaved(laptop);
  await phone.goto(laptop.url());
  await expect(editorOf(phone)).toContainText("Gambar ini belum diunduh.");
  await phone.unroute("**/api/attachments/*");
  await phone.reload();
  const image = editorOf(phone).getByRole("img", { name: "titik" });
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(1);
});

test("memulihkan backup mengganti data di semua perangkat", async ({
  server,
  openDevice,
}) => {
  const [laptop, phone] = await Promise.all([openDevice(), openDevice()]);
  await createNote(laptop, server, "Hanya di server");
  await expectSaved(laptop);
  await settingsOf(laptop, server);
  await laptop.locator('[data-section="backup"] input[type=file]').setInputFiles(BACKUP);
  const dialog = laptop.getByRole("dialog");
  await expect(dialog).toContainText("di server dan semua perangkat Anda");
  await dialog.getByRole("button", { name: "Ganti semua data" }).click();
  await dialog.getByRole("button", { name: "Selesai" }).click();

  await phone.goto(`${server.url}#/projects`);
  await expect(mainOf(phone).getByRole("link", { name: "Renovasi" })).toBeVisible();
  await phone.goto(`${server.url}#/notes`);
  await expect(mainOf(phone).getByRole("link", { name: "Hanya di server" })).toHaveCount(
    0,
  );
});

test("sesi yang dicabut meminta masuk lagi tanpa kehilangan tulisan", async ({
  server,
  openDevice,
}) => {
  const [laptop, phone] = await Promise.all([openDevice(), openDevice()]);
  await server.setPassword("kata sandi baru");
  await createNote(laptop, server, "Setelah dicabut");
  await laptop.getByRole("button", { name: "Masuk lagi" }).click();
  await signIn(laptop, "kata sandi baru");
  await expect(laptop.getByRole("dialog")).toBeHidden();
  await expect(laptop.getByRole("button", { name: "Masuk lagi" })).toBeHidden();

  await phone.getByRole("button", { name: "Masuk lagi" }).click();
  await signIn(phone, "kata sandi baru");
  await phone.goto(`${server.url}#/notes`);
  await expect(
    mainOf(phone).getByRole("link", { name: "Setelah dicabut" }),
  ).toBeVisible();
});

test("keluar dapat menghapus data di perangkat ini, bukan di server", async ({
  server,
  openDevice,
}) => {
  const page = await openDevice();
  await createNote(page, server, "Tetap di server");
  await expectSaved(page);
  const section = await settingsOf(page, server);
  await expect(section).toContainText("Tersinkron");
  await section.getByRole("button", { name: "Sinkronkan sekarang" }).click();
  await expect(section).toContainText("Data di sini sama dengan data di server");
  await section.getByRole("button", { name: "Keluar dari server…" }).click();
  await page.getByLabel("Hapus juga semua data dari perangkat ini").check();
  await page.getByRole("button", { name: "Keluar dan hapus" }).click();

  await expect(headingOf(page)).toHaveText("Masuk ke workspace Anda");
  expect(await readStore(page, "pages")).toEqual([]);
  await signIn(page);
  await page.goto(`${server.url}#/notes`);
  await expect(mainOf(page).getByRole("link", { name: "Tetap di server" })).toBeVisible();
});

test("perubahan lewat CLI langsung tampil di aplikasi", async ({
  server,
  openDevice,
}) => {
  const page = await openDevice();
  await page.goto(`${server.url}#/tasks`);
  const home = await mkdtemp(join(tmpdir(), "cli-"));
  const cli = (args: string[], input = "") =>
    new Promise<string>((resolve, reject) => {
      const env = { ...process.env, PERSONAL_WORKSPACE_CLI_HOME: home };
      const child = execFile(
        process.execPath,
        [CLI, ...args],
        { env },
        (error, stdout, stderr) => {
          if (error) reject(new Error(stderr || stdout || error.message));
          else resolve(stdout);
        },
      );
      child.stdin?.end(input);
    });

  try {
    await cli(["connect", server.url, "--password", "-"], `${PASSWORD}\n`);
    await cli(["task", "add", "Dari agen"]);
    await expect(page.getByRole("checkbox", { name: /Dari agen/ })).toBeVisible();
    await cli(["undo"]);
    await expect(page.getByRole("checkbox", { name: /Dari agen/ })).toHaveCount(0);
  } finally {
    await rm(home, { recursive: true });
  }
});

test("ajakan memasang dan Pengaturan menyebut bahwa catatannya ada di server", async ({
  openDevice,
}) => {
  const page = await openDevice();
  await fakeStorage(page, { persisted: false, usage: 1 });
  await page.reload();
  await expect(headingOf(page)).toHaveText("Hari ini");
  await offerInstall(page);
  await expect(bannerOf(page)).toContainText("Catatan Anda tersimpan di server.");
  await expect(bannerOf(page)).not.toContainText("menghapus");
  await expect(bannerOf(page).getByRole("button", { name: "Pasang" })).toBeVisible();

  await page.getByRole("link", { name: "Pengaturan", exact: true }).click();
  await expect(page.getByText("Sementara")).toBeVisible();
  await expect(
    page.getByText("browser dapat menghapus salinannya di sini, termasuk tulisan"),
  ).toBeVisible();
});

test("petunjuk memasang di Safari tidak meminta backup, karena datanya ada di server", async ({
  openDevice,
}) => {
  const page = await openDevice();
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "vendor", {
      get: () => "Apple Computer, Inc.",
    });
    Object.defineProperty(Navigator.prototype, "userAgent", {
      get: () => "Mozilla/5.0 (iPhone)",
    });
  });
  await page.reload();
  await expect(bannerOf(page)).toContainText("Catatan Anda tersimpan di server.");
  await page.getByRole("button", { name: "Lihat caranya" }).click();
  const guide = page.getByRole("dialog", { name: "Pasang aplikasi" });
  await expect(guide).toContainText("Masuk sekali lagi di sana");
  await expect(guide).not.toContainText("backup");
});

test.describe("dengan service worker", () => {
  test.use({ serviceWorkers: "allow" });

  test("terbuka dengan datanya walaupun server mati", async ({ server, page }) => {
    test.setTimeout(RECONNECT_TIMEOUT);
    await page.goto(server.url);
    await signIn(page);
    await createNote(page, server, "Dibaca di jalan");
    await expectSaved(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await server.stop();
    await page.goto(`${server.url}#/notes`);
    await page.reload();
    await expect(
      mainOf(page).getByRole("link", { name: "Dibaca di jalan" }),
    ).toBeVisible();
    await expect(offlineNote(page).first()).toBeVisible();
    await createNote(page, server, "Ditulis di jalan");
    await expectSaved(page);
    await server.start();
    await expect(offlineNote(page)).toHaveCount(0, { timeout: 18_000 });
    expect(await readStore(page, "pages")).toHaveLength(2);
  });
});
