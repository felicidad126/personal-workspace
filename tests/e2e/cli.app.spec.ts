import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import { headingOf, test as base } from "./support";

/** CLI membuka Chrome-nya sendiri, jadi cukup diuji sekali. */
base.skip(({ browserName }) => browserName !== "chromium", "Hanya untuk Chrome");

const PROGRAM = join(import.meta.dirname, "../../dist-cli/main.js");

type Cli = (...args: string[]) => Promise<string>;

const test = base.extend<{ folder: string; cli: Cli }>({
  // eslint-disable-next-line no-empty-pattern -- bentuk yang diwajibkan Playwright
  folder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), "cli-"));
    await use(folder);
    await rm(folder, { recursive: true, maxRetries: 5 });
  },
  cli: async ({ folder }, use) => {
    const env = {
      ...process.env,
      PERSONAL_WORKSPACE_CLI_HOME: folder,
      CHROME_PATH: chromium.executablePath(),
      // Mesin test tidak memiliki layar; selebihnya sama dengan jendela biasa.
      CHROME_FLAGS: "--headless=new --no-sandbox",
    };
    const cli: Cli = (...args) =>
      new Promise((resolve, reject) => {
        execFile(
          process.execPath,
          [PROGRAM, ...args],
          { env, cwd: folder },
          (error, stdout, stderr) => {
            if (error) reject(new Error(stderr || stdout || error.message));
            else resolve(stdout);
          },
        );
      });
    await use(cli);
    await cli("close");
  },
});

/** Jendela yang dibuka CLI. */
async function windowOf(folder: string, url: string): Promise<Page> {
  const [port] = (
    await readFile(join(folder, "chrome/DevToolsActivePort"), "utf8")
  ).split("\n");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port ?? ""}`);
  const find = () =>
    browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((page) => page.url().startsWith(url));
  await expect.poll(() => find() !== undefined).toBe(true);
  return find() as Page;
}

test("mengubah aplikasi yang sedang terbuka, dan tampilannya langsung ikut", async ({
  baseURL,
  cli,
  folder,
}) => {
  const url = baseURL ?? "";
  await cli("open", "--url", url);
  const page = await windowOf(folder, url);
  await expect(headingOf(page)).toHaveText("Hari ini");

  await page.goto(`${url}/#/tasks`);
  await expect(headingOf(page)).toHaveText("Tugas");
  await cli("task", "add", "Beli cat", "--priority", "high");
  const rowOf = (title: string) => page.getByRole("checkbox", { name: title });
  const row = rowOf("Beli cat");
  await expect(row).toBeVisible();
  await cli("task", "update", "beli cat", "--title", "Beli kuas");
  await expect(rowOf("Beli kuas")).toBeVisible();
  await expect(row).toHaveCount(0);
  await cli("undo");
  await expect(row).toBeVisible();
  await cli("task", "delete", "beli cat", "--yes");
  await expect(row).toHaveCount(0);

  // Catatan yang sedang dibuka ikut berubah, dan ketikan berikutnya tetap tersimpan.
  const added = JSON.parse(
    await cli("note", "add", "Rencana", "--content", "Awal", "--json"),
  ) as { data: { id: string } };
  await page.goto(`${url}/#/notes/${added.data.id}`);
  const editor = page.locator(".tiptap");
  await expect(editor).toHaveText("Awal");
  await cli("note", "update", "rencana", "--append", "Dari CLI");
  await expect(editor).toContainText("Dari CLI");
  await editor.press("ControlOrMeta+End");
  await editor.pressSequentially(" dan dari aplikasi");
  await expect
    .poll(() => cli("note", "get", "rencana", "--format", "text"))
    .toContain("Awal Dari CLI dan dari aplikasi");

  // Setelah jendelanya ditutup, data yang sama tetap dapat dikelola.
  await cli("close");
  expect(await cli("note", "list")).toContain("Rencana");
});

test("file yang dibuat CLI dapat dipulihkan aplikasi, dan sebaliknya", async ({
  page,
  cli,
  folder,
  baseURL,
}) => {
  await cli("new", "kerja.zip");
  await cli("project", "add", "Renovasi");
  await cli("task", "add", "Beli cat", "--project", "renovasi", "--due", "besok");
  await cli("note", "add", "--content", "# Rapat\n\n- butir **tebal**");
  await cli("database", "add", "Belanja");
  await cli("record", "add", "Belanja", "--set", "Nama=Beras");

  await page.goto("/#/settings");
  await page
    .locator('[data-section="backup"] input[type=file]')
    .setInputFiles(join(folder, "kerja.zip"));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Pulihkan data" }).click();
  await expect(page.getByText(/dipulihkan/i).first()).toBeVisible();

  await page.goto("/#/tasks");
  await expect(page.getByRole("checkbox", { name: "Beli cat" })).toBeVisible();
  await page.goto("/#/notes");
  await page.getByRole("main").getByRole("link", { name: "Rapat" }).click();
  await expect(page.locator(".tiptap strong")).toHaveText("tebal");
  await page.goto("/#/databases");
  await expect(page.getByRole("link", { name: "Belanja" })).toBeVisible();

  // Backup dari Chrome milik CLI kembali menjadi file yang dikelola CLI.
  await cli("use", "--browser", "--url", baseURL ?? "");
  await cli("task", "add", "Dari Chrome");
  await cli("backup", "chrome.zip");
  expect(await cli("--file", "chrome.zip", "task", "list")).toContain("Dari Chrome");
});
