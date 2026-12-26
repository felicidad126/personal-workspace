import { expect, type Page } from "@playwright/test";
import {
  breakSaving,
  editorOf,
  expectEditorFocused,
  expectSaved,
  headingOf,
  overflowOf,
  PNG,
  readStore,
  restoreSaving,
  titleOf,
  contentsOf,
  goOffline,
  test,
} from "./support";

test.use({ serviceWorkers: "allow" });

const bannerOf = (page: Page) => page.locator(".banner");

/** Membuka aplikasi dan menunggu sampai semua filenya tersimpan. */
async function visit(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(headingOf(page)).toHaveText("Dasbor");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

async function writeNote(page: Page, title: string, text: string): Promise<void> {
  await page.getByRole("link", { name: "Catatan", exact: true }).click();
  await page.getByRole("button", { name: "Catatan baru" }).click();
  await expect(titleOf(page)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expectEditorFocused(page);
  await page.keyboard.type(text);
}

const versionOf = (page: Page) => page.locator("head").getAttribute("data-version");

test.describe("tanpa internet", () => {
  test("setelah satu kunjungan, semua halaman dapat dibuka langsung", async ({
    page,
    context,
    site,
  }) => {
    await visit(page, site.url);
    await writeNote(page, "Resep rendang", "santan dan lengkuas");
    await expectSaved(page);
    const noteUrl = page.url();

    await goOffline(context, site);

    const other = await context.newPage();
    await other.goto(noteUrl);
    await expect(titleOf(other)).toHaveValue("Resep rendang");
    await expect(editorOf(other)).toHaveText("santan dan lengkuas");
    await other.reload();
    await expect(titleOf(other)).toHaveValue("Resep rendang");

    for (const [path, heading] of [
      ["", "Dasbor"],
      ["#/databases", "Database"],
      ["#/search?q=lengkuas", "Cari"],
      ["#/settings", "Pengaturan"],
    ] as const) {
      const direct = await context.newPage();
      await direct.goto(`${site.url}${path}`);
      await expect(headingOf(direct)).toHaveText(heading);
      if (heading === "Cari") {
        await expect(
          direct.getByRole("main").getByRole("link", { name: /Resep rendang/ }),
        ).toBeVisible();
      }
      await direct.close();
    }
  });

  test("bagian yang dimuat belakangan tetap tersedia di kunjungan pertama", async ({
    page,
    context,
    site,
  }) => {
    await visit(page, site.url);
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true);
    await goOffline(context, site);

    await writeNote(page, "Ditulis offline", "tanpa pernah memuat ulang");
    await expectSaved(page);

    await page.reload();
    await expect(editorOf(page)).toHaveText("tanpa pernah memuat ulang");
  });

  test("statusnya terlihat di sidebar dan di bilah atas", async ({
    page,
    context,
    site,
  }) => {
    await visit(page, site.url);
    const note = page
      .getByRole("status")
      .filter({ hasText: "Offline, semua tetap berfungsi" });
    await expect(note).toHaveCount(0);

    await context.setOffline(true);
    await expect(note).toBeVisible();
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(note).toBeVisible();
    expect(await overflowOf(page)).toBe(0);

    await context.setOffline(false);
    await expect(note).toHaveCount(0);
  });

  test("Settings menunjukkan kesiapan dan versi aplikasi", async ({ page, site }) => {
    await visit(page, site.url);
    await page.getByRole("link", { name: "Pengaturan", exact: true }).click();

    const section = page.locator('[data-section="app"]');
    await expect(section).toContainText("Aplikasi ini dapat dibuka tanpa internet.");
    await expect(section).toContainText(/Versi\s*\d+\.\d+\.\d+/);
  });
});

test.describe("versi baru", () => {
  test("baru aktif setelah disetujui, dan ketikan terakhir ikut tersimpan", async ({
    page,
    site,
  }) => {
    await visit(page, site.url);
    await expect(bannerOf(page)).toHaveCount(0);
    site.release();
    await page.reload();

    await expect(bannerOf(page)).toContainText("Versi baru aplikasi ini sudah siap.");
    await page.getByRole("button", { name: "Nanti" }).click();
    await expect(bannerOf(page)).toHaveCount(0);
    await page.reload();
    await expect(bannerOf(page)).toContainText("Versi baru");
    expect(await versionOf(page)).toBe("1");

    await writeNote(page, "Rapat", "keputusan terakhir");
    await page.getByRole("button", { name: "Perbarui" }).click();

    await expect(page.locator('head[data-version="2"]')).toBeAttached();
    await expect(editorOf(page)).toHaveText("keputusan terakhir");
    await expect(bannerOf(page)).toHaveCount(0);
  });

  test("tab lain ikut diperbarui tanpa kehilangan ketikannya", async ({
    page,
    context,
    site,
  }) => {
    await visit(page, site.url);
    await writeNote(page, "Belanja", "beras");
    await expectSaved(page);
    site.release();
    const other = await context.newPage();
    await other.goto(site.url);
    await expect(bannerOf(other)).toContainText("Versi baru");

    await page.bringToFront();
    await editorOf(page).pressSequentially(" dan telur");
    await other.getByRole("button", { name: "Perbarui" }).click();

    for (const tab of [page, other]) {
      await expect(tab.locator('head[data-version="2"]')).toBeAttached();
    }
    await expect(editorOf(page)).toHaveText("beras dan telur");
  });

  for (const { where, open } of [
    {
      where: "dialog",
      open: (page: Page) => page.getByRole("button", { name: "Cari" }).click(),
    },
    {
      where: "halaman",
      open: (page: Page) => page.getByLabel("Tangkap cepat").click(),
    },
  ]) {
    test(`isian yang belum selesai di ${where} pada tab lain tidak hilang`, async ({
      page,
      context,
      site,
    }) => {
      await visit(page, site.url);
      site.release();
      const other = await context.newPage();
      await other.goto(site.url);
      await expect(bannerOf(other)).toContainText("Versi baru");
      await open(page);
      await page.keyboard.type("belum selesai");

      await other.getByRole("button", { name: "Perbarui" }).click();

      await expect(other.locator('head[data-version="2"]')).toBeAttached();
      await expect(bannerOf(page)).toContainText("Versi baru sudah aktif.");
      expect(await versionOf(page)).toBe("1");
      await expect(page.locator("input:focus")).toHaveValue("belum selesai");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Muat ulang" }).click();
      await expect(page.locator('head[data-version="2"]')).toBeAttached();
    });
  }

  test("menunggu backup yang sedang dibuat sampai terunduh", async ({ page, site }) => {
    await visit(page, site.url);
    await writeNote(page, "Denah", "lantai dua");
    await page.locator('input[type="file"]').setInputFiles(PNG);
    await expect(editorOf(page).locator("img")).toBeVisible();
    await expectSaved(page);
    site.release();
    await page.reload();
    await expect(bannerOf(page)).toContainText("Versi baru");
    await page.goto(`${site.url}#/settings`);
    // Pembacaan lampiran diperlambat, seperti pada workspace yang besar.
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `call`
      const { arrayBuffer } = Blob.prototype;
      Blob.prototype.arrayBuffer = async function (this: Blob) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return arrayBuffer.call(this);
      };
    });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Buat backup" }).click();
    await page.getByRole("button", { name: "Perbarui" }).click();

    const file = await contentsOf(await download);
    expect(file.subarray(0, 2).toString()).toBe("PK");
    await expect(page.locator('head[data-version="2"]')).toBeAttached();
  });

  test("tidak dipasang selama ada catatan yang gagal disimpan", async ({
    page,
    site,
  }) => {
    await visit(page, site.url);
    site.release();
    await page.reload();
    await writeNote(page, "Penting", "awal");
    await expectSaved(page);

    await breakSaving(page, "pages");
    await editorOf(page).pressSequentially(" dan akhir");
    await page.getByRole("button", { name: "Perbarui" }).click();
    await expect(page.getByRole("region", { name: "Notifikasi" })).toContainText(
      "Versi baru belum dipasang",
    );
    expect(await versionOf(page)).toBe("1");

    await restoreSaving(page);
    await page.getByRole("button", { name: "Perbarui" }).click();
    await expect(page.locator('head[data-version="2"]')).toBeAttached();
    await expect(editorOf(page)).toHaveText("awal dan akhir");
  });
});

/** Mengganti jawaban browser tentang penyimpanannya sebelum aplikasi dimuat. */
const fakeStorage = (page: Page, status: { persisted: boolean; usage: number }) =>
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

const offerInstall = (page: Page) =>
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

test.describe("ajakan memasang", () => {
  test("memakai dialog browser, dan hilang setelah terpasang", async ({ page }) => {
    await fakeStorage(page, { persisted: false, usage: 1 });
    await page.goto("/#/settings");
    await expect(page.getByText("Sementara")).toBeVisible();
    await expect(page.getByText("Browser ini tidak menawarkan pemasangan")).toBeVisible();
    await offerInstall(page);
    await expect(page.getByRole("button", { name: "Pasang aplikasi" })).toBeVisible();

    await bannerOf(page).getByRole("button", { name: "Pasang" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-prompted", "true");
    await expect(bannerOf(page)).toHaveCount(0);

    await page.evaluate(() => {
      Object.assign(window, { isAppInstalled: true });
      window.dispatchEvent(new Event("appinstalled"));
    });
    await expect(page.getByText("Terpasang", { exact: true })).toBeVisible();
    await expect(page.getByText("Permanen")).toBeVisible();
  });

  test("tidak muncul lagi setelah ditutup, tetapi tetap ada di Pengaturan", async ({
    page,
  }) => {
    await fakeStorage(page, { persisted: false, usage: 1 });
    await page.goto("/#/settings");
    await expect(page.getByText("Sementara")).toBeVisible();
    await offerInstall(page);
    await bannerOf(page).getByRole("button", { name: "Tutup" }).click();
    await expect(bannerOf(page)).toHaveCount(0);
    await expect
      .poll(() => readStore(page, "metadata"))
      .toContainEqual(expect.objectContaining({ key: "installInviteDismissedAt" }));

    await page.reload();
    await offerInstall(page);
    await expect(page.getByRole("button", { name: "Pasang aplikasi" })).toBeVisible();
    await expect(bannerOf(page)).toHaveCount(0);
  });

  test("tidak mengganggu bila penyimpanan sudah permanen", async ({ page }) => {
    await fakeStorage(page, { persisted: true, usage: 1 });
    await page.goto("/#/settings");
    await expect(page.getByText("Permanen")).toBeVisible();
    await offerInstall(page);
    await expect(page.getByRole("button", { name: "Pasang aplikasi" })).toBeVisible();
    await expect(bannerOf(page)).toHaveCount(0);
  });

  for (const { device, touchPoints, step } of [
    { device: "iPhone", touchPoints: 5, step: "Tambah ke Layar Utama" },
    { device: "Macintosh", touchPoints: 0, step: "Tambah ke Dock" },
  ]) {
    test(`memberi petunjuk manual di Safari ${device}`, async ({ page }) => {
      await page.addInitScript(
        ([name, points]) => {
          Object.defineProperties(Navigator.prototype, {
            vendor: { get: () => "Apple Computer, Inc." },
            userAgent: { get: () => `Mozilla/5.0 (${name})` },
            maxTouchPoints: { get: () => points },
          });
        },
        [device, touchPoints] as const,
      );
      await fakeStorage(page, { persisted: false, usage: 1 });
      await page.goto("/");

      await expect(bannerOf(page)).toContainText("Pasang aplikasi ini");
      await page.getByRole("button", { name: "Lihat caranya" }).click();
      const guide = page.getByRole("dialog", { name: "Pasang aplikasi" });
      await expect(guide).toContainText(step);
      await expect(guide).toContainText("buat backup dulu");
      await guide.getByRole("button", { name: "Tutup" }).click();
      await expect(guide).toHaveCount(0);

      await page.getByRole("link", { name: "Pengaturan", exact: true }).click();
      await expect(page.locator('[data-section="app"]')).toContainText(step);
    });
  }
});

test("memperingatkan sebelum penyimpanan penuh", async ({ page }) => {
  await fakeStorage(page, { persisted: true, usage: 850_000_000 });
  await page.goto("/");

  await expect(bannerOf(page)).toContainText(
    /Penyimpanan hampir penuh: 850\sMB dari sekitar 1\sGB/,
  );
  await page.getByRole("button", { name: "Buka Pengaturan" }).click();
  await expect(headingOf(page)).toHaveText("Pengaturan");
  await bannerOf(page).getByRole("button", { name: "Nanti" }).click();
  await expect(bannerOf(page)).toHaveCount(0);
});

test("peringatan penyimpanan penuh tidak menunggu izin yang belum dijawab", async ({
  page,
}) => {
  await fakeStorage(page, { persisted: false, usage: 850_000_000 });
  // Seperti Firefox selama pengguna mengabaikan pertanyaan izinnya.
  await page.addInitScript(() => {
    StorageManager.prototype.persist = () => new Promise(() => undefined);
  });
  await page.goto("/");

  await expect(bannerOf(page)).toContainText("Penyimpanan hampir penuh");
});
