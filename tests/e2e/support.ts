import {
  expect,
  test as base,
  type BrowserContext,
  type Download,
  type Locator,
  type Page,
} from "@playwright/test";
import { startSite, type Site } from "./site";

/** `test` yang juga berlaku di Firefox dan WebKit. */
export const test = base.extend<{
  openProfile: () => Promise<BrowserContext>;
  site: Site;
}>({
  /** Membuka profil browser baru yang masih kosong, seperti di perangkat lain. */
  openProfile: async ({ browser, browserName, playwright }, use) => {
    const opened: BrowserContext[] = [];
    await use(async () => {
      if (browserName !== "webkit") {
        const context = await browser.newContext();
        opened.push(context);
        return context;
      }
      // Seperti Safari di mode privat, profil sementara WebKit menolak menyimpan Blob.
      const context = await playwright.webkit.launchPersistentContext("");
      opened.push(context);
      // Tanpa ini, ajakan memasang untuk Safari tampil di semua test.
      await context.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "vendor", {
          get: () => "",
          configurable: true,
        });
      });
      return context;
    });
    for (const context of opened) await context.close();
  },
  context: async ({ openProfile }, use) => {
    const context = await openProfile();
    const violations: string[] = [];
    context.on("console", (message) => {
      if (/content.security.policy/i.test(message.text()))
        violations.push(message.text());
    });
    await use(context);
    expect(violations, "Pelanggaran Content Security Policy").toEqual([]);
  },
  /** Aplikasi di alamat tersendiri, untuk test yang memakai service worker. */
  site: async ({ baseURL }, use) => {
    const site = await startSite(baseURL ?? "");
    await use(site);
    await site.close();
  },
});

/** Mematikan server, lalu jaringannya. */
export async function goOffline(context: BrowserContext, site: Site): Promise<void> {
  await site.close();
  // Di WebKit, mode offline Playwright juga menghentikan jawaban service worker.
  if (context.browser()?.browserType().name() !== "webkit")
    await context.setOffline(true);
}

/** Isi file yang diunduh. Berbeda dari `path()`, ini juga berlaku di browser jarak jauh. */
export async function contentsOf(download: Download): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export const expectToast = (page: Page, text: string | RegExp): Promise<void> =>
  expect(page.getByRole("region", { name: "Notifikasi" })).toContainText(text);

/** Cmd+K di Mac, Ctrl+K di tempat lain. WebKit selalu mengaku sebagai Mac. */
export const pressSearchShortcut = async (page: Page): Promise<void> => {
  const isMac = await page.evaluate(() => navigator.userAgent.includes("Mac"));
  await page.keyboard.press(isMac ? "Meta+k" : "Control+k");
};

/** Membaca seluruh isi satu object store langsung dari browser. */
export const readStore = (page: Page, store: string): Promise<unknown[]> =>
  page.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const fail = () => {
          reject(new Error("Database gagal dibaca"));
        };
        const open = indexedDB.open("personal-workspace-db");
        open.onerror = fail;
        open.onsuccess = () => {
          const rows = open.result.transaction(name).objectStore(name).getAll();
          rows.onerror = fail;
          rows.onsuccess = () => {
            open.result.close();
            resolve(rows.result);
          };
        };
      }),
    store,
  );

/** Menaikkan versi database seolah-olah versi aplikasi yang lebih baru sudah dipakai. */
export const upgradeDatabase = (page: Page, version: number): Promise<void> =>
  page.evaluate(
    (target) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("personal-workspace-db", target);
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => {
          reject(new Error("Database gagal dinaikkan versinya"));
        };
      }),
    version,
  );

export const PNG = {
  name: "titik.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

export const titleOf = (page: Page) => page.getByRole("textbox", { name: "Judul" });
export const editorOf = (page: Page) =>
  page.getByRole("textbox", { name: "Isi catatan" });

/**
 * Tiptap meminta fokus sekali lagi pada frame berikutnya. Tanpa menunggunya, uji yang langsung
 * berpindah ke tombol lain akan kehilangan fokusnya lagi.
 */
export async function expectEditorFocused(page: Page): Promise<void> {
  await expect(editorOf(page)).toBeFocused();
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve);
      }),
  );
}

export const expectSaved = (page: Page) =>
  expect(page.locator(".save-status")).toHaveText("Tersimpan");

/** Membuat catatan lewat antarmuka dan membiarkan kursor di awal isinya. */
export async function createNote(page: Page, title: string): Promise<void> {
  await page.goto("/#/notes");
  await page.getByRole("button", { name: "Catatan baru" }).click();
  await expect(titleOf(page)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expectEditorFocused(page);
}

/** `scope` dapat dipersempit bila tombol yang sama juga ada di sidebar. */
export async function chooseFromMenu(
  scope: Page | Locator,
  menu: string,
  item: string,
): Promise<void> {
  await scope.getByRole("button", { name: menu }).click();
  await scope.getByRole("menuitem", { name: item }).click();
}

/** Membuat penulisan ke satu store gagal sampai halaman dimuat ulang atau dipulihkan. */
export const breakSaving = (
  page: Page,
  store: string,
  errorName = "UnknownError",
): Promise<void> =>
  page.evaluate(
    ([broken, name]) => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `apply`
      const { put, add } = IDBObjectStore.prototype;
      const failing = (original: typeof put): typeof put =>
        function (this: IDBObjectStore, ...args) {
          if (this.name === broken) throw new DOMException("Simulasi", name);
          return original.apply(this, args);
        };
      Object.assign(IDBObjectStore.prototype, { put: failing(put), add: failing(add) });
      Object.assign(window, {
        restoreSaving: () => {
          Object.assign(IDBObjectStore.prototype, { put, add });
        },
      });
    },
    [store, errorName],
  );

export const restoreSaving = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (window as unknown as { restoreSaving: () => void }).restoreSaving();
  });

/** Berapa piksel halaman, dan dialog yang terbuka, lebih lebar daripada tempatnya. */
export const overflowOf = (page: Page): Promise<number> =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll("dialog[open]")].reduce(
      (total, { scrollWidth, clientWidth }) => total + scrollWidth - clientWidth,
      0,
    ),
  );

/** Isi halaman, tanpa sidebar yang memuat tautan ke semua catatan. */
export const mainOf = (page: Page) => page.getByRole("main");

/** Judul halaman, bukan judul dialog yang sedang terbuka di atasnya. */
export const headingOf = (page: Page) =>
  page.getByRole("main").getByRole("heading", { level: 1 });

export async function openTasks(page: Page): Promise<void> {
  await page.goto("/#/tasks");
  await expect(headingOf(page)).toHaveText("Tugas");
}

/** Judul tugas yang terlihat, dari atas ke bawah, termasuk subtugas. */
export const taskTitles = (page: Page): Promise<string[]> =>
  page
    .locator("main .task-title")
    .evaluateAll((inputs) =>
      inputs
        .filter((input) => input.checkVisibility())
        .map((input) => (input as HTMLTextAreaElement).value),
    );

export const expectTasks = (page: Page, titles: string[]): Promise<void> =>
  expect.poll(() => taskTitles(page)).toEqual(titles);

/** Menambah tugas berturut-turut lewat kolom tambah di halaman yang sedang terbuka. */
export async function addTasks(
  page: Page,
  titles: string[],
  label = "Tambah tugas",
): Promise<void> {
  const input = page.getByRole("textbox", { name: label, exact: true });
  for (const title of titles) {
    await input.fill(title);
    await input.press("Enter");
    await expect(checkboxOf(page, title)).toBeVisible();
  }
}

export const checkboxOf = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: `Selesai: ${title}`, exact: true });

export const panelOf = (page: Page) => page.getByRole("dialog", { name: "Detail tugas" });

export async function openTaskPanel(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: `Detail ${title}`, exact: true }).click();
  await expect(panelOf(page)).toBeVisible();
}

/** Membuat project lewat antarmuka dan membiarkan halamannya terbuka. */
export async function createProject(page: Page, name: string): Promise<void> {
  await page.goto("/#/projects");
  await page.getByRole("button", { name: "Project baru" }).click();
  await page.getByRole("textbox", { name: "Nama" }).fill(name);
  await page.getByRole("button", { name: "Buat project" }).click();
  await expect(headingOf(page)).toHaveText(name);
}

interface SeedColumn {
  name: string;
  type: string;
  options?: string[];
}

interface DatabaseSeed {
  name: string;
  columns: SeedColumn[];
  /** Nilai menurut urutan kolom; `undefined` berarti kosong. */
  rows: unknown[][];
}

/** Menulis database beserta barisnya langsung ke IndexedDB, lalu membuka halamannya. */
export async function seedDatabase(page: Page, seed: DatabaseSeed): Promise<string> {
  await page.goto("/#/databases");
  await expect(headingOf(page)).toHaveText("Database");
  const id = await page.evaluate(
    ({ name, columns, rows }) =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open("personal-workspace-db");
        open.onsuccess = () => {
          const stores = ["workspaces", "databases", "databaseRecords", "databaseViews"];
          const tx = open.result.transaction(stores, "readwrite");
          const workspaces = tx.objectStore("workspaces").getAll();
          const databaseId = crypto.randomUUID();
          workspaces.onsuccess = () => {
            const [workspace] = workspaces.result as { id: string }[];
            const now = Date.now();
            const base = () => ({
              id: crypto.randomUUID() as string,
              workspaceId: workspace?.id,
              createdAt: now,
              updatedAt: now,
              rev: 1,
            });
            const properties = columns.map((column) => ({
              id: crypto.randomUUID(),
              ...column,
            }));
            const ids = properties.map((property) => property.id);
            tx.objectStore("databases").put({
              ...base(),
              id: databaseId,
              name,
              properties,
            });
            tx.objectStore("databaseViews").put({
              ...base(),
              databaseId,
              name: "Tabel",
              type: "table",
              filters: [],
              sorts: [],
              visibleProperties: ids,
            });
            rows.forEach((values, index) => {
              const entries = ids.map((key, column) => [key, values[column]] as const);
              tx.objectStore("databaseRecords").put({
                ...base(),
                databaseId,
                position: now + index,
                // `undefined` menjadi `null` saat dikirim ke halaman.
                values: Object.fromEntries(entries.filter(([, value]) => value != null)),
              });
            });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve(databaseId);
          };
          tx.onabort = () => {
            reject(new Error("Database contoh gagal ditulis"));
          };
        };
      }),
    seed,
  );
  await page.goto(`/#/databases/${id}`);
  await expect(headingOf(page)).toHaveText(seed.name);
  return id;
}

/** Sel tabel menurut urutan yang tampil, dihitung dari nol. */
export const cellAt = (page: Page, row: number, column: number) =>
  page.locator("[data-row]").nth(row).locator("[data-property]").nth(column);

/** Teks satu kolom dari atas ke bawah. */
export const expectColumn = (
  page: Page,
  column: number,
  texts: string[],
): Promise<void> =>
  expect
    .poll(() =>
      page
        .locator("[data-row]")
        .evaluateAll(
          (rows, index) =>
            rows.map((row) =>
              row.querySelectorAll("[data-property]")[index]?.textContent.trim(),
            ),
          column,
        ),
    )
    .toEqual(texts);

export const columnButton = (page: Page, name: string) =>
  page.getByRole("columnheader", { name, exact: true }).getByRole("button");

export const expectColumns = (page: Page, names: string[]): Promise<void> =>
  expect
    .poll(() => page.locator(".column-button > span").allTextContents())
    .toEqual(names);

export async function chooseColumnAction(
  page: Page,
  column: string,
  action: string,
): Promise<void> {
  await columnButton(page, column).click();
  await page.getByRole("menuitem", { name: action }).click();
}

/** Menekan Tab dan menunggu satu frame, karena WebKit baru menggulir ke fokusnya di sana. */
export async function pressTab(page: Page): Promise<void> {
  await page.keyboard.press("Tab");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          setTimeout(resolve);
        });
      }),
  );
}

export const bannerOf = (page: Page) => page.locator(".banner");

/** Mengganti jawaban browser tentang penyimpanannya sebelum aplikasi dimuat. */
export const fakeStorage = (page: Page, status: { persisted: boolean; usage: number }) =>
  page.addInitScript(({ persisted, usage }) => {
    let isPersisted = persisted;
    Object.assign(StorageManager.prototype, {
      persisted: () => Promise.resolve(isPersisted),
      persist: () => {
        // Seperti Chromium, izin diberikan setelah aplikasinya terpasang.
        isPersisted ||= "isAppInstalled" in window;
        return Promise.resolve(isPersisted);
      },
      estimate: () => Promise.resolve({ usage, quota: 1_000_000_000 }),
    });
  }, status);

/** Browser menawarkan pemasangan aplikasi ini. */
export const offerInstall = (page: Page) =>
  page.evaluate(() => {
    const offer = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(offer, {
      prompt: () => {
        document.body.dataset["prompted"] = String(offer.defaultPrevented);
        return Promise.resolve();
      },
    });
    window.dispatchEvent(offer);
  });
