import { expect, type Page } from "@playwright/test";
import { readStore, test } from "./support";

const colorScheme = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);

test("tema tersimpan dan sudah diterapkan sebelum aplikasi dimuat", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(page.getByRole("radio", { name: "Ikuti sistem" })).toBeChecked();

  await page.getByRole("radio", { name: "Gelap" }).check();
  await expect.poll(() => colorScheme(page)).toBe("dark");
  await expect
    .poll(() => readStore(page, "settings"))
    .toContainEqual(expect.objectContaining({ key: "theme", value: "dark" }));

  // Tanpa bundle aplikasi, hanya HTML dan CSS yang bekerja.
  await page.route("**/*.js", (route) => route.abort());
  await page.reload();
  expect(await colorScheme(page)).toBe("dark");

  await page.unroute("**/*.js");
  await page.reload();
  await expect(page.getByRole("radio", { name: "Gelap" })).toBeChecked();
});

test("tema tetap pulih dari database bila cermin localStorage hilang", async ({
  page,
}) => {
  await page.goto("/#/settings");
  await page.getByRole("radio", { name: "Gelap" }).check();
  await expect
    .poll(() => readStore(page, "settings"))
    .toContainEqual(expect.objectContaining({ key: "theme", value: "dark" }));

  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.reload();

  await expect.poll(() => colorScheme(page)).toBe("dark");
});

test("perubahan tema diikuti tab lain", async ({ page, context }) => {
  await page.goto("/#/settings");
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Dashboard");

  await page.getByRole("radio", { name: "Gelap" }).check();

  await expect.poll(() => colorScheme(other)).toBe("dark");
});

test("menampilkan perlindungan data dan pemakaian penyimpanan", async ({ page }) => {
  await page.goto("/#/settings");

  await expect(page.getByText(/^(Permanen|Sementara)$/)).toBeVisible();
  await expect(page.getByText(/dari sekitar .+ [GT]B/)).toBeVisible();
});
