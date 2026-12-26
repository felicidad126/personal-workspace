import { expect, type Page } from "@playwright/test";
import {
  chooseFromMenu,
  createNote,
  expectSaved,
  expectToast,
  overflowOf,
  test,
  titleOf,
} from "./support";

const tree = (page: Page) => page.locator(".sidebar .page-tree");
const linkIn = (page: Page, title: string) =>
  tree(page).getByRole("link", { name: title, exact: true });
const addWithin = async (page: Page, title: string) => {
  const address = page.url();
  await page.getByRole("button", { name: "Tambah halaman di dalam" }).click();
  await expect(page).not.toHaveURL(address);
  // Isian halaman sebelumnya masih terlihat sesaat setelah alamatnya berganti.
  await expect(titleOf(page)).toHaveValue("");
  await titleOf(page).fill(title);
  await expectSaved(page);
};

/** Judul di sidebar dari atas ke bawah, didahului satu tanda `-` untuk setiap tingkat. */
const outline = (page: Page): Promise<string[]> =>
  tree(page)
    .getByRole("link")
    .evaluateAll((links) =>
      links.map((link) => {
        let depth = 0;
        for (let list = link.closest("ul ul"); list; depth += 1) {
          list = list.parentElement?.closest("ul ul") ?? null;
        }
        return "-".repeat(depth) + link.textContent.trim();
      }),
    );

test("halaman disusun bertingkat, dipindahkan, dan tetap ada setelah refresh", async ({
  page,
}) => {
  await createNote(page, "Renovasi");
  await addWithin(page, "Dapur");
  await addWithin(page, "Cat");
  await expect.poll(() => outline(page)).toEqual(["Renovasi", "-Dapur", "--Cat"]);

  const place = page.getByRole("navigation", { name: "Letak halaman" });
  await expect(place.getByRole("link")).toHaveText([
    "Semua catatan",
    "Renovasi",
    "Dapur",
  ]);
  await place.getByRole("link", { name: "Renovasi" }).click();
  await expect(titleOf(page)).toHaveValue("Renovasi");
  await addWithin(page, "Teras");
  await expect
    .poll(() => outline(page))
    .toEqual(["Renovasi", "-Dapur", "--Cat", "-Teras"]);

  await linkIn(page, "Teras").hover();
  await chooseFromMenu(page, "Tindakan untuk Teras", "Naikkan");
  await expect
    .poll(() => outline(page))
    .toEqual(["Renovasi", "-Teras", "-Dapur", "--Cat"]);

  await linkIn(page, "Dapur").hover();
  await chooseFromMenu(page, "Tindakan untuk Dapur", "Pindahkan ke…");
  const dialog = page.getByRole("dialog");
  // Halaman tidak dapat dipindahkan ke dalam dirinya sendiri.
  await expect(dialog.getByRole("listitem")).toHaveText([
    /Tingkat teratas/,
    /Renovasi/,
    /Teras/,
  ]);
  await dialog.getByRole("button", { name: /Tingkat teratas/ }).click();
  await expectToast(page, "“Dapur” dipindahkan ke tingkat teratas.");
  await expect.poll(() => outline(page)).toEqual(["Renovasi", "-Teras", "Dapur", "-Cat"]);

  await tree(page).getByRole("button", { name: "Halaman di dalam Dapur" }).click();
  await expect(linkIn(page, "Cat")).toBeHidden();
  await page.reload();
  await expect.poll(() => outline(page)).toEqual(["Renovasi", "-Teras", "Dapur"]);
});

test("arsip dan penghapusan membawa halaman di dalamnya", async ({ page }) => {
  await createNote(page, "Renovasi");
  await addWithin(page, "Dapur");
  await linkIn(page, "Renovasi").click();
  await expect(titleOf(page)).toHaveValue("Renovasi");

  await chooseFromMenu(page, "Tindakan untuk catatan ini", "Arsipkan");
  await expect(page.getByText("Catatan ini ada di arsip.")).toBeVisible();
  await expect.poll(() => outline(page)).toEqual([]);
  await page.getByRole("button", { name: "Pulihkan" }).click();
  await expect.poll(() => outline(page)).toEqual(["Renovasi", "-Dapur"]);

  await linkIn(page, "Dapur").click();
  await expect(titleOf(page)).toHaveValue("Dapur");
  await linkIn(page, "Renovasi").hover();
  await chooseFromMenu(page, "Tindakan untuk Renovasi", "Hapus…");
  await expect(page.getByRole("dialog")).toContainText(
    "“Renovasi” beserta 1 halaman di dalamnya akan dihapus permanen.",
  );
  await page.getByRole("button", { name: "Hapus semuanya" }).click();

  // Catatan yang sedang dibuka ikut terhapus.
  await expect(page).toHaveURL(/#\/notes$/);
  await expect.poll(() => outline(page)).toEqual([]);
});

test("di ponsel, susunan halaman ada di menu dan menutup setelah memilih", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await createNote(page, "Renovasi rumah dengan judul yang panjang sekali");
  for (const title of ["Dapur", "Dinding", "Cat", "Warna", "Putih", "Contoh", "Toko"]) {
    await addWithin(page, title);
  }
  expect(await overflowOf(page)).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "Buka menu" }).click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer.getByRole("link", { name: "Toko" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await drawer.getByRole("link", { name: "Dapur" }).click();
  await expect(drawer).toBeHidden();
  await expect(titleOf(page)).toHaveValue("Dapur");

  await page.getByRole("button", { name: "Buka menu" }).click();
  await drawer.getByRole("button", { name: "Tambah halaman", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(titleOf(page)).toHaveValue("");
});
