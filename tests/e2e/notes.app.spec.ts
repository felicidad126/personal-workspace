import { expect, type Locator, type Page } from "@playwright/test";
import {
  breakSaving,
  chooseFromMenu,
  createNote,
  editorOf,
  expectEditorFocused,
  expectSaved,
  mainOf,
  overflowOf,
  PNG,
  readStore,
  restoreSaving,
  titleOf,
  expectToast,
  test,
} from "./support";

const status = (page: Page) => page.locator(".save-status");
const backToList = (page: Page) =>
  page.getByRole("link", { name: "Semua catatan" }).click();
const openNote = (page: Page, title: string) =>
  mainOf(page).getByRole("link", { name: title, exact: true }).click();
const attach = (
  page: Page,
  files: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0],
) => page.getByLabel("File untuk dilampirkan").setInputFiles(files);

/** Menempel ke isi catatan tanpa memakai papan klip perangkat yang menjalankan test. */
const paste = (
  page: Page,
  content: { html: string; text: string } | { png: string },
): Promise<void> =>
  editorOf(page).evaluate((element, source) => {
    const data = new DataTransfer();
    if ("png" in source) {
      const bytes = Uint8Array.from(atob(source.png), (char) => char.charCodeAt(0));
      data.items.add(new File([bytes], "layar.png", { type: "image/png" }));
    } else {
      data.setData("text/html", source.html);
      data.setData("text/plain", source.text);
    }
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Firefox mengosongkan data yang diberikan lewat constructor.
    Object.defineProperty(event, "clipboardData", { value: data });
    element.dispatchEvent(event);
  }, content);

test("isi, tabel, gambar, dan lampiran tetap ada setelah refresh", async ({ page }) => {
  await createNote(page, "Anggaran");
  await page.keyboard.type("Rincian biaya");
  await page.keyboard.press("Enter");
  await chooseFromMenu(page, "Sisipkan", "Tabel");
  await page.keyboard.type("Pos");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Jumlah");
  await chooseFromMenu(page, "Tabel", "Tambah kolom di kanan");
  await chooseFromMenu(page, "Tabel", "Hapus baris");
  await page.keyboard.press("Control+End");
  await attach(page, [
    PNG,
    { name: "nota.txt", mimeType: "text/plain", buffer: Buffer.from("isi nota") },
  ]);
  await expect(page.locator(".attachment-name")).toHaveText("nota.txt");
  // Kursor pindah ke bawah lampiran, sehingga ketikan tidak menimpanya.
  await page.keyboard.type("Lunas");
  await expectSaved(page);

  await page.reload();

  await expect(titleOf(page)).toHaveValue("Anggaran");
  await expect(editorOf(page).getByText("Rincian biaya")).toBeVisible();
  await expect(editorOf(page).getByText("Lunas")).toBeVisible();
  await expect(editorOf(page).getByRole("row")).toHaveCount(2);
  await expect(editorOf(page).getByRole("row").first().getByRole("cell")).toHaveCount(4);
  const image = editorOf(page).getByRole("img", { name: "titik" });
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(1);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Unduh nota.txt" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("nota.txt");
  expect((await readDownload(download)).toString()).toBe("isi nota");
});

test("mengetik lalu langsung berpindah catatan tidak kehilangan perubahan", async ({
  page,
}) => {
  await createNote(page, "Pertama");
  await page.keyboard.type("satu dua tiga");
  await backToList(page);
  await createNote(page, "Kedua");
  await page.keyboard.type("empat lima");
  await page.goto("/#/notes");
  await openNote(page, "Pertama");
  await expect(editorOf(page)).toHaveText("satu dua tiga");

  await page.reload();
  await expect(editorOf(page)).toHaveText("satu dua tiga");
  await backToList(page);
  await openNote(page, "Kedua");
  await expect(editorOf(page)).toHaveText("empat lima");
});

test("menutup halaman ditahan selama masih ada yang belum tersimpan", async ({
  page,
}) => {
  await createNote(page, "Terburu-buru");
  await expectSaved(page);
  await page.keyboard.type("kalimat terakhir");

  const dialogType = new Promise<string>((resolve) => {
    page.once("dialog", (dialog) => {
      resolve(dialog.type());
      void dialog.dismiss();
    });
  });
  await page.evaluate(() => {
    location.reload();
  });
  expect(await dialogType).toBe("beforeunload");
  await expectSaved(page);

  await page.reload();
  await expect(editorOf(page)).toHaveText("kalimat terakhir");
});

test("kegagalan menyimpan terlihat, tidak membuang perubahan, dan dapat dicoba lagi", async ({
  page,
}) => {
  await page.clock.install();
  await createNote(page, "Rapuh");
  await expectSaved(page);

  await breakSaving(page, "pages");
  await page.keyboard.type("jangan hilang");
  await expect(status(page)).toHaveText("Gagal menyimpan, mencoba lagi…");
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(status(page)).toHaveText("Gagal menyimpan", { timeout: 200 });
  }).toPass();
  await expect(page.getByText("Perubahan terakhir belum tersimpan.")).toBeVisible();

  // Berpindah halaman memperingatkan, dan perubahannya masih ada saat kembali.
  await backToList(page);
  await expectToast(page, "Perubahan pada “Rapuh” belum tersimpan.");
  await page.getByRole("button", { name: "Tutup" }).click();
  await openNote(page, "Rapuh");
  await expect(editorOf(page)).toHaveText("jangan hilang");
  await expect(status(page)).not.toHaveText("Tersimpan");

  await restoreSaving(page);
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(status(page)).toHaveText("Tersimpan", { timeout: 200 });
  }).toPass();
  await page.reload();
  await expect(editorOf(page)).toHaveText("jangan hilang");
});

test("penyimpanan penuh langsung dijelaskan", async ({ page }) => {
  await createNote(page, "Penuh");
  await expectSaved(page);
  await breakSaving(page, "pages", "QuotaExceededError");
  await page.keyboard.type("x");

  const retry = page.getByRole("button", { name: "Coba lagi" });
  await expect(retry).toBeVisible();
  await restoreSaving(page);
  await retry.click();
  await expectSaved(page);
  await expect(retry).toBeHidden();
});

test("tab lain mengikuti perubahan, dan edit bersamaan tidak saling menimpa", async ({
  page,
  context,
}) => {
  await createNote(page, "Bersama");
  await page.keyboard.type("awal");
  await expectSaved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(editorOf(other)).toHaveText("awal");

  await page.keyboard.type(" diperbarui");
  await expect(editorOf(other)).toHaveText("awal diperbarui");

  await editorOf(other).click();
  await other.keyboard.press("Control+End");
  await Promise.all([page.keyboard.type(" kiri"), other.keyboard.type(" kanan")]);
  const conflictIn = (tab: Page) =>
    tab.getByText("Bagian yang sama di catatan ini diubah di tempat lain");
  await expect
    .poll(async () => [
      await conflictIn(page).isVisible(),
      await conflictIn(other).isVisible(),
    ])
    .toContain(true);
  const [loser, winner] = (await conflictIn(page).isVisible())
    ? [page, other]
    : [other, page];
  await expectSaved(winner);
  const [lost, kept] = [
    await editorOf(loser).textContent(),
    await editorOf(winner).textContent(),
  ];

  await loser
    .getByRole("button", { name: "Simpan versi ini sebagai catatan baru" })
    .click();
  await expect(conflictIn(loser)).toBeHidden();
  await expect(editorOf(loser)).toHaveText(lost ?? "");
  await expect.poll(async () => (await readStore(page, "pages")).length).toBe(2);
  await winner.reload();
  await expect(editorOf(winner)).toHaveText(kept ?? "");
  expect(lost).not.toBe(kept);
});

test("catatan yang dihapus di tab lain masih dapat diselamatkan", async ({
  page,
  context,
}) => {
  await createNote(page, "Diperebutkan");
  await page.keyboard.type("penting");
  await expectSaved(page);
  const other = await context.newPage();
  await other.goto("/#/notes");
  await chooseFromMenu(mainOf(other), "Tindakan untuk Diperebutkan", "Hapus…");
  await other.getByRole("button", { name: "Hapus catatan" }).click();
  await expect(other.getByText("Belum ada catatan")).toBeVisible();

  await expect(page.getByText("Catatan ini sudah dihapus di tempat lain.")).toBeVisible();
  await page
    .getByRole("button", { name: "Simpan versi ini sebagai catatan baru" })
    .click();
  await expect(mainOf(other).getByRole("link", { name: "Diperebutkan" })).toBeVisible();
  await expect(editorOf(page)).toHaveText("penting");
});

test("tautan catatan mengikuti judul baru dan menandai yang dihapus", async ({
  page,
}) => {
  await createNote(page, "Tujuan");
  await expectSaved(page);
  await createNote(page, "Asal");
  await chooseFromMenu(page, "Sisipkan", "Tautan ke catatan…");
  await page.getByRole("searchbox", { name: "Cari judul" }).fill("tuju");
  await page.keyboard.press("Enter");
  await page.keyboard.type("dan seterusnya");
  await expect(editorOf(page)).toHaveText("Tujuan dan seterusnya");

  await editorOf(page).getByRole("link", { name: "Tujuan" }).click();
  await expect(titleOf(page)).toHaveValue("Tujuan");
  await titleOf(page).fill("Judul baru");
  await page.goBack();
  const link = editorOf(page).getByRole("link", { name: "Judul baru" });
  await link.click();
  await expect(titleOf(page)).toHaveValue("Judul baru");

  await chooseFromMenu(page, "Tindakan untuk catatan ini", "Hapus…");
  await page.getByRole("button", { name: "Hapus catatan" }).click();
  await openNote(page, "Asal");
  await expect(editorOf(page)).toHaveText("Catatan dihapus dan seterusnya");
});

test("skrip di HTML yang diimpor atau ditempel tidak berjalan", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  const evil = `<title>Impor</title><p>teks aman</p>
    <script>window.diretas = 1</script>
    <img src="https://contoh.invalid/pelacak.png" onerror="window.diretas = 2">
    <img src="x" onerror="window.diretas = 3">
    <svg onload="window.diretas = 4"></svg>
    <iframe srcdoc="<script>parent.diretas = 5</script>"></iframe>
    <a href="javascript:window.diretas = 6">klik</a>
    <details open ontoggle="window.diretas = 7">x</details>`;

  await page.goto("/#/notes");
  await page.getByLabel("File untuk diimpor").setInputFiles({
    name: "catatan.html",
    mimeType: "text/html",
    buffer: Buffer.from(evil),
  });
  await expect(titleOf(page)).toHaveValue("Impor");
  await expect(editorOf(page)).toContainText("teks aman");
  await editorOf(page).click();
  await paste(page, { html: evil, text: "teks aman" });
  await expect(editorOf(page).getByText("teks aman")).toHaveCount(2);
  await editorOf(page).getByText("klik").first().click();
  await expectSaved(page);
  await page.reload();
  await expect(editorOf(page).getByText("teks aman")).toHaveCount(2);

  expect(await page.evaluate(() => "diretas" in window)).toBe(false);
  await expect(
    editorOf(page).locator("[href^='javascript'], script, iframe"),
  ).toHaveCount(0);
  expect(requests.filter((url) => url.includes("contoh.invalid"))).toEqual([]);
});

test("ekspor Markdown dapat diimpor kembali, dan ekspor HTML memuat gambarnya", async ({
  page,
}) => {
  await createNote(page, "Bolak-balik");
  await page.keyboard.type("1. bukan daftar **");
  await page.keyboard.press("Control+Home");
  await attach(page, PNG);
  await expect(editorOf(page).getByRole("img", { name: "titik" })).toBeVisible();
  await expectSaved(page);

  const exportAs = async (item: string) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      chooseFromMenu(page, "Tindakan untuk catatan ini", item),
    ]);
    return { name: download.suggestedFilename(), buffer: await readDownload(download) };
  };
  const htmlFile = await exportAs("Ekspor HTML");
  expect(htmlFile.name).toBe("Bolak-balik.html");
  expect(htmlFile.buffer.toString()).toContain(PNG.buffer.toString("base64"));

  const markdownFile = await exportAs("Ekspor Markdown");
  expect(markdownFile.name).toBe("Bolak-balik.md");
  expect(markdownFile.buffer.toString()).toContain("![titik](titik.png)");
  await expectToast(page, "hanya menyebut nama lampirannya");

  await page.goto("/#/notes");
  await page
    .getByLabel("File untuk diimpor")
    .setInputFiles({ ...markdownFile, mimeType: "text/markdown" });
  await expect(titleOf(page)).toHaveValue("Bolak-balik");
  await expect(editorOf(page)).toContainText("bukan daftar **");
});

test("gambar dapat ditempel dan diberi teks alternatif", async ({ page }) => {
  await createNote(page, "Tempel");
  await paste(page, { png: PNG.buffer.toString("base64") });

  await expect(editorOf(page).getByRole("img", { name: "layar" })).toBeVisible();
  await editorOf(page).locator(".attachment-image").click();
  await page.getByRole("button", { name: "Teks alternatif…" }).click();
  await page.getByRole("textbox", { name: "Isi gambar" }).fill("Grafik penjualan");
  await page.keyboard.press("Enter");
  await expectSaved(page);

  await page.reload();
  await expect(
    editorOf(page).getByRole("img", { name: "Grafik penjualan" }),
  ).toBeVisible();
});

test("file yang dijatuhkan dilampirkan di editor dan diabaikan di luarnya", async ({
  page,
}) => {
  await createNote(page, "Jatuhkan");
  await page.keyboard.type("teks");
  const drop = (selector: string) =>
    page.locator(selector).evaluate((element, base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([bytes], "foto.png", { type: "image/png" }));
      const { left, top } = element.getBoundingClientRect();
      const event = new DragEvent("drop", {
        dataTransfer,
        bubbles: true,
        cancelable: true,
        clientX: left + 5,
        clientY: top + 5,
      });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    }, PNG.buffer.toString("base64"));

  expect(await drop(".note-title")).toBe(true);
  expect(await drop(".ProseMirror p")).toBe(true);
  await expect(editorOf(page).getByRole("img", { name: "foto" })).toHaveCount(1);
  await expect(editorOf(page)).toContainText("teks");
  await expectSaved(page);
  expect(await readStore(page, "attachments")).toHaveLength(1);
});

test("menu tetap di tempatnya pada browser tanpa anchor positioning", async ({
  page,
}) => {
  await page.route("**/*.css", async (route) => {
    const response = await route.fetch();
    const css = (await response.text()).replaceAll("position-area", "tak-didukung");
    await route.fulfill({ response, body: css });
  });
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (...args: [string]) =>
      args[0] !== "position-area" && supports(...args);
  });
  await createNote(page, "Lama");
  await page.keyboard.type("https://contoh.id ");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");

  const boxOf = async (locator: Locator) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("Elemen tidak terlihat");
    return box;
  };
  const bubble = await boxOf(page.getByRole("toolbar", { name: "Format pilihan" }));
  const link = await boxOf(editorOf(page).getByRole("link"));
  expect(bubble.y).toBeGreaterThanOrEqual(link.y + link.height);
  expect(bubble.y).toBeLessThan(link.y + link.height + 24);

  for (const name of ["Sisipkan", "Tindakan untuk catatan ini"]) {
    const trigger = page.getByRole("button", { name });
    await trigger.click();
    // Posisi cadangan dihitung tepat sebelum fokus masuk ke menu.
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    const [button, menu] = [await boxOf(trigger), await boxOf(page.getByRole("menu"))];
    expect(Math.abs(menu.y - button.y - button.height), name).toBeLessThan(12);
    expect(menu.x, name).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width, name).toBeLessThanOrEqual(1280);
    await page.keyboard.press("Escape");
  }
});

test("file yang ditolak dijelaskan dan tidak disisipkan", async ({ page }) => {
  await createNote(page, "Tolak");
  await attach(page, {
    name: "skrip.html",
    mimeType: "text/html",
    buffer: Buffer.from("<script></script>"),
  });
  await expect(page.getByRole("region", { name: "Notifikasi" })).toContainText(
    "skrip.html",
  );
  expect(await readStore(page, "attachments")).toEqual([]);
});

test("tautan dapat ditambah, diperiksa, dan dihapus", async ({ page }) => {
  await createNote(page, "Tautan");
  await page.keyboard.type("situs");
  await page.keyboard.press("Control+a");
  await page
    .getByRole("toolbar", { name: "Format", exact: true })
    .getByRole("button", { name: "Tautan" })
    .click();
  const address = page.getByRole("textbox", { name: "Alamat" });
  await address.fill("javascript:alert(1)");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Masukkan alamat web atau email yang valid."),
  ).toBeVisible();
  await expect(address).toBeFocused();
  await address.fill("contoh.id/a");
  await page.keyboard.press("Enter");
  const link = editorOf(page).getByRole("link", { name: "situs" });
  await expect(link).toHaveAttribute("href", "https://contoh.id/a");

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Ubah" }).click();
  await address.fill("");
  await page.keyboard.press("Enter");
  await expect(link).toHaveCount(0);
  await expect(editorOf(page)).toHaveText("situs");
});

test("toolbar, menu, dan dialog dapat dipakai dengan keyboard", async ({ page }) => {
  await createNote(page, "Papan ketik");
  await page.keyboard.type("tebal");
  await page.keyboard.press("Control+a");

  await page.keyboard.press("Alt+F10");
  await expect(page.getByRole("button", { name: "Urungkan" })).toBeFocused();
  for (let press = 0; press < 3; press++) await page.keyboard.press("ArrowRight");
  const bold = page
    .getByRole("toolbar", { name: "Format", exact: true })
    .getByRole("button", { name: "Tebal" });
  await expect(bold).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(editorOf(page).locator("strong")).toHaveText("tebal");
  await expectEditorFocused(page);

  // Fokus kembali ke tombol yang terakhir dipakai; menu dibuka dengan panah bawah.
  await page.keyboard.press("Alt+F10");
  await expect(bold).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Teks" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editorOf(page).getByRole("heading", { level: 2 })).toHaveText("tebal");
  await expectEditorFocused(page);

  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Teks" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Gaya paragraf" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expectEditorFocused(page);

  const more = page.getByRole("button", { name: "Tindakan untuk catatan ini" });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "Tambah halaman di dalam" }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Batal" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(titleOf(page)).toHaveValue("Papan ketik");
});

test("daftar dapat disaring, disematkan, diarsipkan, dan mengingat pilihannya", async ({
  page,
}) => {
  await page.goto("/#/notes");
  await expect(page.getByText("Belum ada catatan")).toBeVisible();
  for (const title of ["Lama", "Baru"]) {
    await createNote(page, title);
    await page.getByLabel("Tambah tag").fill(title === "Lama" ? "Arsip Kerja," : "rumah");
    await page.getByLabel("Tambah tag").press("Enter");
    await expect(page.getByRole("button", { name: /^Hapus tag/ })).toHaveCount(1);
    await expectSaved(page);
  }
  await backToList(page);
  const links = page.locator(".note-item a");
  await expect(links).toHaveText(["Baru", "Lama"]);

  await chooseFromMenu(mainOf(page), "Tindakan untuk Lama", "Sematkan");
  await expect(links).toHaveText(["Lama", "Baru"]);

  await page.getByRole("combobox", { name: "Tag" }).selectOption({ label: "#rumah" });
  await expect(links).toHaveText(["Baru"]);
  await openNote(page, "Baru");
  await chooseFromMenu(page, "Tindakan untuk catatan ini", "Arsipkan");
  await expect(page.getByText("Catatan ini ada di arsip.")).toBeVisible();
  await backToList(page);
  await expect(page.getByText("Tidak ada catatan dengan tag #rumah")).toBeVisible();
  await page.getByRole("button", { name: "Arsip", exact: true }).click();
  await expect(links).toHaveText(["Baru"]);
  await chooseFromMenu(mainOf(page), "Tindakan untuk Baru", "Pulihkan dari arsip");
  await page.getByRole("button", { name: "Aktif" }).click();
  await expect(links).toHaveText(["Baru"]);
});

test("isi yang tidak dikenal tidak dibuka dan tidak ditimpa", async ({ page }) => {
  await createNote(page, "Dari masa depan");
  await expectSaved(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("personal-workspace-db");
        open.onsuccess = () => {
          const store = open.result
            .transaction("pages", "readwrite")
            .objectStore("pages");
          const rows = store.getAll();
          rows.onsuccess = () => {
            const [record] = rows.result as Record<string, unknown>[];
            store.put({
              ...record,
              content: { type: "doc", content: [{ type: "kanvas" }] },
            });
            store.transaction.oncomplete = () => {
              open.result.close();
              resolve();
            };
          };
        };
      }),
  );
  await page.reload();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Catatan tidak dapat dibuka",
  );
  expect(await readStore(page, "pages")).toMatchObject([
    { title: "Dari masa depan", content: { content: [{ type: "kanvas" }] } },
  ]);
});

test("alamat catatan yang tidak ada dijelaskan", async ({ page }) => {
  await page.goto("/#/notes/tidak-ada");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Catatan tidak ditemukan",
  );
  await page.getByRole("link", { name: "Buka semua catatan" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Catatan");
});

test("lampiran yang tidak dipakai dapat dibersihkan dari Settings", async ({ page }) => {
  await createNote(page, "Lampiran");
  await attach(page, PNG);
  await expect(editorOf(page).getByRole("img", { name: "titik" })).toBeVisible();
  await expectSaved(page);
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "Bersihkan lampiran" }).click();
  await expect(
    page.getByText("Tidak ada lampiran yang perlu dibersihkan."),
  ).toBeVisible();
  expect(await readStore(page, "attachments")).toHaveLength(1);
});

test("judul tidak dapat digulir walaupun hurufnya lebih tinggi daripada barisnya", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 400 });
  await createNote(page, "Rencana kerja");
  await page.keyboard.type("baris");
  for (let line = 0; line < 12; line += 1) await page.keyboard.press("Enter");
  await titleOf(page).focus();
  // Seperti Segoe UI di Windows, yang memunculkan kotak gulir di judul satu baris.
  await titleOf(page).evaluate((title) => {
    title.style.lineHeight = "0.8";
  });
  const top = async () => (await titleOf(page).boundingBox())?.y ?? 0;
  const before = await top();
  await titleOf(page).hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(top).toBeLessThan(before);
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("catatan dengan tabel lebar dan teks panjang tidak meluber", async ({ page }) => {
    const long = "Pertanggungjawabanpelaksanaananggarandepartemen2026";
    await createNote(page, long);
    await page.keyboard.type(`${long}${long}`);
    await page.keyboard.press("Enter");
    await chooseFromMenu(page, "Sisipkan", "Tabel");
    for (let column = 0; column < 3; column++) {
      await chooseFromMenu(page, "Tabel", "Tambah kolom di kanan");
    }
    await attach(page, {
      name: `${long}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from("x"),
    });
    await expect(page.locator(".attachment-name")).toHaveText(`${long}.txt`);
    await expectSaved(page);
    expect(await overflowOf(page)).toBe(0);

    // Tautan tetap dapat dibuka di layar sentuh, tempat menu format tidak ditampilkan.
    await page.keyboard.type("https://contoh.id ");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const bubble = page.getByRole("toolbar", { name: "Format pilihan" });
    await expect(bubble.getByRole("link")).toHaveAttribute("href", "https://contoh.id");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(bubble).toBeHidden();

    // Menu di tepi layar tetap terlihat seluruhnya.
    await page.getByRole("button", { name: "Tindakan untuk catatan ini" }).click();
    const box = await page.getByRole("menu").boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
    await page.keyboard.press("Escape");

    await backToList(page);
    await expect(page.locator(".note-item")).toBeVisible();
    expect(await overflowOf(page)).toBe(0);
  });
});

async function readDownload(download: {
  createReadStream: () => Promise<NodeJS.ReadableStream>;
}): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}
