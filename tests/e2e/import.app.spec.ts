import { expect, type Page } from "@playwright/test";
import { docmostFiles, zipOf } from "../docmost-export";
import { editorOf, expectToast, mainOf, overflowOf, test, titleOf } from "./support";

const zipFile = (files: Record<string, string | Uint8Array>, name: string) => ({
  name,
  mimeType: "application/zip",
  buffer: Buffer.from(zipOf(files)),
});

async function importFiles(page: Page, ...files: ReturnType<typeof zipFile>[]) {
  await page.goto("/#/notes");
  await page.getByLabel("File untuk diimpor").setInputFiles(files);
}

test("ekspor Docmost diimpor dengan susunan, lampiran, dan tautannya", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await importFiles(page, zipFile(docmostFiles(), "Rumah-space-export.zip"));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { level: 1 })).toHaveText(
    "Impor selesai, 3 file tidak ikut",
  );
  await expect(dialog).toContainText("5 halaman dan 2 lampiran diimpor.");
  await expect(dialog.getByRole("listitem")).toHaveText([
    "hilang.png",
    "diagram.drawio.svg",
    "diagram.drawio.svg",
  ]);
  expect(await overflowOf(page)).toBeLessThanOrEqual(0);
  await dialog.getByRole("button", { name: "Buka halamannya" }).click();

  await expect(titleOf(page)).toHaveValue("Rumah");
  const inside = page.getByRole("region", { name: "Halaman di dalam" });
  await expect(inside.getByRole("link")).toHaveText(["Resep", "Panduan Server"]);
  await inside.getByRole("link", { name: "Panduan Server" }).click();
  await expect(titleOf(page)).toHaveValue("Panduan Server");
  const image = editorOf(page).getByRole("img", { name: "Denah" });
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBe(1);
  await expect(editorOf(page).getByText("manual.pdf").first()).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Selesai: Pasang Node" }),
  ).toBeChecked();
  await editorOf(page).getByRole("link", { name: "Pasang & atur" }).click();
  await expect(titleOf(page)).toHaveValue("Pasang & atur");
});

test("beberapa file diimpor sekaligus, dan yang rusak tidak menghentikan yang lain", async ({
  page,
}) => {
  const markdown = {
    mimeType: "text/markdown",
    buffer: Buffer.from("# Dari judul\n\nisi"),
  };
  await importFiles(
    page,
    { ...markdown, name: "a.md" },
    { ...markdown, name: "rusak.zip" },
    zipFile({ "Buku/Bab 1.md": "satu", "Buku/Bab 2.md": "dua" }, "buku.zip"),
  );
  await expectToast(page, "2 file diimpor.");
  await expectToast(page, "3 halaman dan 0 lampiran diimpor.");
  await expectToast(page, "File ini bukan ZIP yang dapat dibaca.");
  await expect(mainOf(page).locator(".note-summary > a")).toHaveCount(4);
  await expect(page.getByText("Mengimpor…")).toBeHidden();
});
