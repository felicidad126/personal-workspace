import { expect, type Page } from "@playwright/test";
import { test } from "./support";

const PATHS: Record<string, string> = {
  "Hari ini": "",
  Catatan: "notes",
  Tugas: "tasks",
  Proyek: "projects",
  Tabel: "databases",
  Pengaturan: "settings",
};
const PAGES = Object.keys(PATHS);
const pathOf = (name: string) => PATHS[name] ?? "";
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("semua halaman dapat dibuka lewat URL dan lewat sidebar", async ({ page }) => {
  for (const name of PAGES) {
    await page.goto("about:blank");
    await page.goto(`/#/${pathOf(name)}`);
    await expect(heading(page)).toHaveText(name);
    await expect(page).toHaveTitle(`${name} · Personal Workspace`);
  }

  for (const name of PAGES) {
    const link = page.getByRole("link", { name, exact: true });
    await link.click();
    await expect(heading(page)).toHaveText(name);
    await expect(page).toHaveURL(new RegExp(`#/${pathOf(name)}$`));
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[aria-current]:visible")).toHaveCount(1);
  }

  await page.goBack();
  await expect(heading(page)).toHaveText("Tabel");
});

test("alamat yang tidak dikenal mengarahkan kembali ke Dashboard", async ({ page }) => {
  await page.goto("/#/tidak-ada");
  await expect(heading(page)).toHaveText("Halaman tidak ditemukan");

  await page.getByRole("link", { name: "Buka Hari ini" }).click();
  await expect(heading(page)).toHaveText("Hari ini");
});

test("navigasi dapat dilakukan hanya dengan keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(heading(page)).toHaveText("Hari ini");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Langsung ke konten" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveURL(/\/$/);

  await page.reload();
  await expect(heading(page)).toHaveText("Hari ini");
  // Skip link, tombol sidebar, Cari, Hari ini, Tugas, Catatan.
  for (let press = 0; press < 6; press++) await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Catatan", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Catatan");
  await expect(heading(page)).toBeFocused();
});

test("sidebar yang disembunyikan tetap tersembunyi setelah refresh", async ({ page }) => {
  await page.goto("/");
  const hide = page.getByRole("button", { name: "Sembunyikan sidebar" });
  const show = page.getByRole("button", { name: "Tampilkan sidebar" });

  await hide.click();
  await expect(show).toBeFocused();
  await expect(page.getByRole("navigation")).toBeHidden();

  await page.reload();
  await expect(show).toBeVisible();
  await expect(page.getByRole("navigation")).toBeHidden();

  await show.click();
  await expect(hide).toBeFocused();
  await expect(page.getByRole("navigation")).toBeVisible();
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("tidak ada halaman yang meluber", async ({ page }) => {
    for (const name of PAGES) {
      await page.goto(`/#/${pathOf(name)}`);
      await expect(heading(page)).toHaveText(name);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, name).toBe(0);
    }
  });

  test("sidebar menjadi drawer yang menutup setelah memilih halaman", async ({
    page,
  }) => {
    await page.goto("/");
    const drawer = page.getByRole("dialog", { name: "Menu" });
    const open = page.getByRole("button", { name: "Buka menu" });

    await open.click();
    await drawer.getByRole("link", { name: "Tugas", exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(heading(page)).toHaveText("Tugas");
    await expect(heading(page)).toBeFocused();

    // Link ke halaman yang sama pun menutup drawer.
    await open.click();
    await drawer.getByRole("link", { name: "Tugas", exact: true }).click();
    await expect(drawer).toBeHidden();

    await open.click();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await page.mouse.click(350, 400);
    await expect(drawer).toBeHidden();
  });

  test("drawer tidak melewati layar pendek dan tetap dapat digulir", async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 260 });
    await page.goto("/");
    await page.getByRole("button", { name: "Buka menu" }).click();

    const drawer = page.getByRole("dialog", { name: "Menu" });
    const box = await drawer.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? Infinity)).toBeLessThan(260);
    await drawer.getByRole("link", { name: "Pengaturan" }).click();
    await expect(heading(page)).toHaveText("Pengaturan");
  });

  test("garis fokus hanya terlihat saat memakai papan ketik", async ({ page }) => {
    await page.goto("/");
    const open = page.getByRole("button", { name: "Buka menu" });
    const close = page.getByRole("button", { name: "Tutup menu" });

    await open.click();
    await expect(close).toBeFocused();
    await expect(close).toHaveCSS("outline-style", "none");
    await close.click();
    await expect(open).toBeFocused();
    await expect(open).toHaveCSS("outline-style", "none");

    await page.keyboard.press("Enter");
    await expect(close).toBeFocused();
    await expect(close).toHaveCSS("outline-style", "solid");
  });

  test("drawer menutup saat layar melebar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Buka menu" }).click();
    await page.setViewportSize({ width: 1024, height: 740 });

    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
    await page.getByRole("link", { name: "Catatan", exact: true }).click();
    await expect(heading(page)).toHaveText("Catatan");
  });
});
