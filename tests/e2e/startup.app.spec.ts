import { expect } from "@playwright/test";
import { readStore, upgradeDatabase, test } from "./support";

test("first run membuat satu workspace, juga setelah refresh dan di dua tab", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([page.goto("/"), other.goto("/")]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");

  expect(await readStore(page, "workspaces")).toHaveLength(1);
});

test("menjelaskan bila data berasal dari versi yang lebih baru", async ({ page }) => {
  await page.goto("/favicon.svg");
  await upgradeDatabase(page, 999);

  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Data tidak dapat dibuka",
  );
  await expect(page.getByText("versi aplikasi yang lebih baru")).toBeVisible();
});

test("memberi tahu bila versi baru di tab lain mengambil alih data", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  const other = await context.newPage();
  await other.goto("/favicon.svg");

  await upgradeDatabase(other, 999);

  await expect(page.locator(".banner")).toContainText("terputus dari datanya");
  await expect(page.getByRole("button", { name: "Muat ulang" })).toBeVisible();
});

test("menampilkan error tak tertangani sebagai toast yang dapat ditutup", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");

  await page.evaluate(() => {
    void Promise.reject(new Error("uji"));
  });
  const toast = page.getByRole("region", { name: "Notifikasi" });
  await expect(toast).toContainText("Terjadi kesalahan yang tidak terduga");

  await toast.getByRole("button", { name: "Tutup" }).click();
  await expect(toast).toBeHidden();
});
