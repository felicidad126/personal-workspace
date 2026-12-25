import { expect, type Page } from "@playwright/test";
import { test } from "./support";

const PAGES = ["Dashboard", "Notes", "Tasks", "Projects", "Databases", "Settings"];
const pathOf = (name: string) => (name === "Dashboard" ? "" : name.toLowerCase());
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("semua halaman dapat dibuka lewat URL dan lewat sidebar", async ({ page }) => {
  for (const name of PAGES) {
    await page.goto("about:blank");
    await page.goto(`/#/${pathOf(name)}`);
    await expect(heading(page)).toHaveText(name);
    await expect(page).toHaveTitle(`${name} · Personal Workspace`);
  }

  for (const name of PAGES) {
    const link = page.getByRole("link", { name });
    await link.click();
    await expect(heading(page)).toHaveText(name);
    await expect(page).toHaveURL(new RegExp(`#/${pathOf(name)}$`));
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[aria-current]:visible")).toHaveCount(1);
  }

  await page.goBack();
  await expect(heading(page)).toHaveText("Databases");
});

test("alamat yang tidak dikenal mengarahkan kembali ke Dashboard", async ({ page }) => {
  await page.goto("/#/tidak-ada");
  await expect(heading(page)).toHaveText("Halaman tidak ditemukan");

  await page.getByRole("link", { name: "Buka Dashboard" }).click();
  await expect(heading(page)).toHaveText("Dashboard");
});

test("navigasi dapat dilakukan hanya dengan keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(heading(page)).toHaveText("Dashboard");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Langsung ke konten" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveURL(/\/$/);

  await page.reload();
  await expect(heading(page)).toHaveText("Dashboard");
  // Skip link, tombol sidebar, Cari, Dashboard, Notes.
  for (let press = 0; press < 5; press++) await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Notes" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Notes");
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
    await drawer.getByRole("link", { name: "Tasks" }).click();
    await expect(drawer).toBeHidden();
    await expect(heading(page)).toHaveText("Tasks");
    await expect(heading(page)).toBeFocused();

    // Link ke halaman yang sama pun menutup drawer.
    await open.click();
    await drawer.getByRole("link", { name: "Tasks" }).click();
    await expect(drawer).toBeHidden();

    await open.click();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await page.mouse.click(350, 400);
    await expect(drawer).toBeHidden();
  });

  test("drawer menutup saat layar melebar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Buka menu" }).click();
    await page.setViewportSize({ width: 1024, height: 740 });

    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
    await page.getByRole("link", { name: "Notes" }).click();
    await expect(heading(page)).toHaveText("Notes");
  });
});
