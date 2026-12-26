import { expect, type Page } from "@playwright/test";
import { createNote, editorOf, expectSaved, overflowOf, test, titleOf } from "./support";

const menuOf = (page: Page) => page.getByRole("listbox", { name: "Bentuk blok" });
const optionsOf = (page: Page) => menuOf(page).getByRole("option");
const gripOf = (page: Page) => page.getByRole("button", { name: "Tindakan blok" });

/**
 * Isi catatan dari atas ke bawah, misalnya `["p Satu", "taskList [x] Dua | [ ] Tiga"]`,
 * tanpa paragraf kosong yang selalu ada di akhir.
 */
const blocks = (page: Page): Promise<string[]> =>
  editorOf(page).evaluate((editor) =>
    [...editor.querySelectorAll(":scope > *:not(p.is-empty:last-child)")].map((block) => {
      const name = (block as HTMLElement).dataset.type ?? block.tagName.toLowerCase();
      const content = /^(?:ul|ol|taskList)$/.test(name)
        ? [...block.children]
            .map((item) => {
              const { checked } = (item as HTMLElement).dataset;
              const text = item.querySelector("p")?.textContent ?? "";
              return checked ? `[${checked === "true" ? "x" : " "}] ${text}` : text;
            })
            .join(" | ")
        : [...block.querySelectorAll("summary, p")]
            .map((p) => p.textContent)
            .join(" > ") || block.textContent;
      return `${name} ${content}`.trim();
    }),
  );

const expectBlocks = (page: Page, expected: string[]) =>
  expect.poll(() => blocks(page)).toEqual(expected);

/** Memilih blok lewat menu garis miring. */
async function insertBlock(page: Page, query: string): Promise<void> {
  await page.keyboard.type(`/${query}`);
  await expect(optionsOf(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(menuOf(page)).toBeHidden();
}

/** Menyeret pegangan blok berisi `text` ke tepi atas atau bawah `target`. */
async function drag(page: Page, text: string, side: "atas" | "bawah", target: string) {
  const find = (content: string) => editorOf(page).getByText(content, { exact: true });
  await find(text).hover();
  await gripOf(page).hover();
  await page.mouse.down();
  const box = await find(target).boundingBox();
  if (!box) throw new Error(`${target} tidak terlihat`);
  const y = side === "atas" ? box.y + 3 : box.y + box.height - 3;
  await page.mouse.move(box.x + 5, y, { steps: 5 });
  await expect(page.locator(".drop-marker")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".drop-marker")).toBeHidden();
}

test("menu garis miring menyaring, dipilih dengan keyboard, dan dapat dibatalkan", async ({
  page,
}) => {
  await createNote(page, "Menu blok");
  await page.keyboard.type("/");
  await expect(optionsOf(page)).toHaveCount(15);
  await expect(optionsOf(page).first()).toHaveAttribute("aria-selected", "true");
  const active = await optionsOf(page).first().getAttribute("id");
  await expect(editorOf(page)).toHaveAttribute("aria-activedescendant", active ?? "");
  expect(await overflowOf(page)).toBeLessThanOrEqual(0);

  await page.keyboard.type("judul");
  await expect(optionsOf(page)).toHaveText([/Judul 1/, /Judul 2/, /Judul 3/]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bagian");
  await page.keyboard.press("Enter");
  await expectBlocks(page, ["h2 Bagian"]);

  await page.keyboard.type("/todo");
  await expect(optionsOf(page)).toHaveText([/Checklist/]);
  await page.keyboard.press("Escape");
  await expect(menuOf(page)).toBeHidden();
  await page.keyboard.type(" dan/atau 1/2");
  await expect(menuOf(page)).toBeHidden();
  await page.keyboard.press("Enter");
  await expectBlocks(page, ["h2 Bagian", "p /todo dan/atau 1/2"]);

  await page.keyboard.type("/kutip");
  await optionsOf(page).click();
  await page.keyboard.type("Pepatah");
  await expect(editorOf(page).locator("blockquote")).toHaveText("Pepatah");
});

test("checklist dicentang, dilanjutkan dengan Enter, dan tersimpan", async ({ page }) => {
  await createNote(page, "Belanja");
  await insertBlock(page, "centang");
  await page.keyboard.type("Cat tembok");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Kuas");
  await page.getByRole("checkbox", { name: "Selesai: Cat tembok" }).click();
  await expectBlocks(page, ["taskList [x] Cat tembok | [ ] Kuas"]);
  await expectSaved(page);

  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Selesai: Cat tembok" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Selesai: Kuas" })).not.toBeChecked();
});

test("Backspace di judul blok lipat menghapus satu huruf utuh", async ({ page }) => {
  await createNote(page, "Emoji");
  await insertBlock(page, "lipat");
  await page.keyboard.type("Ide 👩‍💻💡");
  const summary = editorOf(page).locator("summary");
  await page.keyboard.press("Backspace");
  await expect(summary).toHaveText("Ide 👩‍💻");
  await page.keyboard.press("Backspace");
  await expect(summary).toHaveText("Ide");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("!");
  await expect(summary).toHaveText("Id!");
});

test("blok lipat ditulis, ditutup, dan dibuka lagi", async ({ page }) => {
  await createNote(page, "Lipat");
  await insertBlock(page, "lipat");
  await page.keyboard.type("Rincian");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Isi di dalam");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Di luar");
  await expectBlocks(page, ["details Rincian > Isi di dalam", "p Di luar"]);
  await expectSaved(page);

  await page.reload();
  const toggle = editorOf(page).getByRole("button", { name: "Isi Rincian" });
  const inside = editorOf(page).getByText("Isi di dalam");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(inside).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(inside).toBeVisible();
  // Melipat bukan menyunting.
  await expect(page.locator(".save-status")).toHaveText("Tersimpan");
});

test("blok digeser dengan tetikus, juga antara daftar dan blok lipat", async ({
  page,
}) => {
  await createNote(page, "Geser");
  await page.keyboard.type("Satu");
  await page.keyboard.press("Enter");
  await insertBlock(page, "centang");
  await page.keyboard.type("Beli");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Pasang");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await insertBlock(page, "lipat");
  await page.keyboard.type("Rincian");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Isi");
  const details = "details Rincian > Isi";
  await expectBlocks(page, ["p Satu", "taskList [ ] Beli | [ ] Pasang", details]);

  await drag(page, "Pasang", "atas", "Beli");
  await expectBlocks(page, ["p Satu", "taskList [ ] Pasang | [ ] Beli", details]);
  await drag(page, "Beli", "atas", "Satu");
  await expectBlocks(page, [
    "taskList [ ] Beli",
    "p Satu",
    "taskList [ ] Pasang",
    details,
  ]);
  await drag(page, "Satu", "bawah", "Isi");
  await expectBlocks(page, [
    "taskList [ ] Beli | [ ] Pasang",
    "details Rincian > Isi > Satu",
  ]);
  await expect(editorOf(page).getByText("Satu", { exact: true })).toBeVisible();
  await expectSaved(page);
  await page.reload();
  await expect(editorOf(page)).toBeVisible();
  await expectBlocks(page, [
    "taskList [ ] Beli | [ ] Pasang",
    "details Rincian > Isi > Satu",
  ]);
});

test("pegangan sejajar dengan baris pertama setiap bentuk blok", async ({ page }) => {
  await createNote(page, "Sejajar");
  await insertBlock(page, "centang");
  await page.keyboard.type("Centang");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- Butir");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Judul");
  await page.keyboard.press("Enter");
  await insertBlock(page, "lipat");
  await page.keyboard.type("Rincian");
  for (const text of ["Centang", "Butir", "Judul", "Rincian"]) {
    const line = editorOf(page).getByText(text, { exact: true });
    await line.hover();
    await expect
      .poll(async () => {
        const [grip, words] = [
          await gripOf(page).boundingBox(),
          await line.boundingBox(),
        ];
        if (!grip || !words) return undefined;
        const isLeft = grip.x + grip.width <= words.x;
        const offset = grip.y + grip.height / 2 - (words.y + words.height / 2);
        return isLeft && Math.abs(offset) <= 2 ? "sejajar" : `${text}: ${offset}`;
      })
      .toBe("sejajar");
  }
});

test("Escape membatalkan geseran, dan klik pada pegangan membuka menunya", async ({
  page,
}) => {
  await createNote(page, "Pegangan");
  for (const text of ["Satu", "Dua", "Tiga"]) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await editorOf(page).getByText("Tiga").hover();
  await gripOf(page).hover();
  await page.mouse.down();
  await editorOf(page).getByText("Satu").hover();
  await page.keyboard.press("Escape");
  await expect(page.locator(".drop-marker")).toBeHidden();
  await page.mouse.up();
  await expectBlocks(page, ["p Satu", "p Dua", "p Tiga"]);

  await editorOf(page).getByText("Dua").hover();
  await gripOf(page).click();
  await page.getByRole("menuitem", { name: "Gandakan blok" }).click();
  await expectBlocks(page, ["p Satu", "p Dua", "p Dua", "p Tiga"]);
  await editorOf(page).getByText("Satu").hover();
  await gripOf(page).click();
  await page.getByRole("menuitem", { name: "Hapus blok" }).click();
  await expectBlocks(page, ["p Dua", "p Dua", "p Tiga"]);
});

test("menu blok yang terbuka mengikuti bloknya saat tab lain mengubah catatan", async ({
  page,
  context,
}) => {
  await createNote(page, "Dua tab");
  for (const text of ["Satu", "Dua", "Tiga"]) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await expectSaved(page);
  await editorOf(page).getByText("Dua").hover();
  await gripOf(page).click();
  const remove = page.getByRole("menuitem", { name: "Hapus blok" });
  await expect(remove).toBeVisible();

  const other = await context.newPage();
  await other.goto(page.url());
  await editorOf(other).getByText("Satu").click();
  await other.keyboard.press("End");
  await other.keyboard.press("Enter");
  await other.keyboard.type("Dari tab lain");
  await expectBlocks(page, ["p Satu", "p Dari tab lain", "p Dua", "p Tiga"]);

  await remove.click();
  await expectBlocks(page, ["p Satu", "p Dari tab lain", "p Tiga"]);
  await expectBlocks(other, ["p Satu", "p Dari tab lain", "p Tiga"]);
});

test("blok dipindahkan tanpa tetikus, lewat pintasan dan menu", async ({ page }) => {
  await createNote(page, "Papan ketik");
  for (const text of ["Satu", "Dua"]) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("Tiga");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  // Di ujung tidak terjadi apa-apa.
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expectBlocks(page, ["p Tiga", "p Satu", "p Dua"]);
  await expect(
    page.getByRole("status").filter({ hasText: "Blok dipindahkan ke urutan 1 dari" }),
  ).toHaveCount(1);
  // Kursor ikut bersama bloknya.
  await page.keyboard.type("!");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expectBlocks(page, ["p Satu", "p Tiga!", "p Dua"]);

  await page.getByRole("button", { name: "Blok", exact: true }).click();
  await page.getByRole("menuitem", { name: "Turunkan blok" }).click();
  await expectBlocks(page, ["p Satu", "p Dua", "p Tiga!"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expectBlocks(page, ["p Satu", "p Tiga!", "p Dua"]);
});

test("halaman baru dari menu garis miring berada di dalam dan ditautkan", async ({
  page,
}) => {
  await createNote(page, "Induk");
  await page.keyboard.type("Lihat ");
  await insertBlock(page, "halaman baru");
  await expect(titleOf(page)).toHaveValue("");
  await titleOf(page).fill("Anak");
  await expectSaved(page);
  const place = page.getByRole("navigation", { name: "Letak halaman" });
  await place.getByRole("link", { name: "Induk" }).click();
  await expect(titleOf(page)).toHaveValue("Induk");
  await expect(editorOf(page).getByRole("link", { name: "Anak" })).toBeVisible();
  const inside = page.getByRole("region", { name: "Halaman di dalam" });
  await expect(inside.getByRole("link", { name: "Anak" })).toBeVisible();
});

test.describe("layar sentuh 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test("menu blok muat dan dapat disentuh", async ({ page }) => {
    await createNote(page, "Ponsel");
    await page.keyboard.type("Kalimat yang cukup panjang sampai ke tepi /");
    await expect(optionsOf(page)).toHaveCount(15);
    expect(await overflowOf(page)).toBeLessThanOrEqual(0);
    await optionsOf(page).filter({ hasText: "Checklist" }).tap();
    await expect(menuOf(page)).toBeHidden();
    await expectBlocks(page, ["taskList [ ] Kalimat yang cukup panjang sampai ke tepi"]);
  });
});
