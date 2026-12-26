import { expect, type Page } from "@playwright/test";
import type { Page as Note } from "@/modules/notes/model/page";
import type { Project } from "@/modules/projects/model/project";
import type { Task } from "@/modules/tasks/model/task";
import {
  addTasks,
  breakSaving,
  checkboxOf,
  chooseFromMenu,
  createNote,
  createProject,
  expectSaved,
  expectTasks,
  headingOf,
  openTasks,
  overflowOf,
  readStore,
  restoreSaving,
  titleOf,
  test,
} from "./support";

const formOf = (page: Page) => page.getByRole("dialog", { name: /^(Project baru|Ubah)/ });
const nameOf = (page: Page) => page.getByRole("textbox", { name: "Nama" });
const projectLinks = (page: Page) => page.locator(".note-item a");
const projectSelect = (page: Page) => page.getByRole("combobox", { name: "Project" });
const readProjects = async (page: Page) =>
  (await readStore(page, "projects")) as Project[];

async function openProjects(page: Page): Promise<void> {
  await page.goto("/#/projects");
  await expect(headingOf(page)).toHaveText("Project");
}

test("project dapat dibuat, diubah, dan bertahan setelah refresh", async ({ page }) => {
  await openProjects(page);
  await expect(page.getByText("Belum ada project")).toBeVisible();
  await page.getByRole("button", { name: "Project baru" }).click();
  await expect(nameOf(page)).toBeFocused();
  await nameOf(page).fill("  Renovasi rumah ");
  await page.getByLabel("Deskripsi").fill("Dapur dulu,\nlalu kamar.");
  await page.getByLabel("Tanggal mulai").fill("2030-01-05");
  await page.getByLabel("Tenggat").fill("2030-03-01");
  await page.getByRole("radio", { name: "Hijau" }).check();
  await page.getByRole("button", { name: "Buat project" }).click();

  await expect(headingOf(page)).toHaveText("Renovasi rumah");
  await expect(page).toHaveTitle("Renovasi rumah · Personal Workspace");
  await page.reload();
  await expect(headingOf(page)).toHaveText("Renovasi rumah");
  await expect(page.getByRole("main")).toContainText("Mulai 5 Jan 2030");
  await expect(page.getByRole("main")).toContainText("Tenggat 1 Mar 2030");
  await expect(page.getByText("Dapur dulu,\nlalu kamar.")).toBeVisible();

  await chooseFromMenu(page, "Tindakan untuk project ini", "Ubah…");
  await expect(nameOf(page)).toHaveValue("Renovasi rumah");
  await expect(page.getByLabel("Deskripsi")).toHaveValue("Dapur dulu,\nlalu kamar.");
  await expect(page.getByLabel("Tenggat")).toHaveValue("2030-03-01");
  await expect(page.getByRole("radio", { name: "Hijau" })).toBeChecked();
  await nameOf(page).fill("Renovasi");
  await page.getByLabel("Status").selectOption("Ditunda");
  await page.getByLabel("Tenggat").fill("");
  await page.getByRole("radio", { name: "Tanpa warna" }).check();
  await page.getByRole("button", { name: "Simpan perubahan" }).click();
  await expect(formOf(page)).toBeHidden();
  await expect(headingOf(page)).toHaveText("Renovasi");
  await expect(page).toHaveTitle("Renovasi · Personal Workspace");
  await expect(page.getByRole("main")).toContainText("Ditunda");

  const [saved] = await readProjects(page);
  expect(saved).toMatchObject({
    name: "Renovasi",
    description: "Dapur dulu,\nlalu kamar.",
    startDate: Date.UTC(2030, 0, 5),
  });
  expect(saved).not.toHaveProperty("dueDate");
  expect(saved).not.toHaveProperty("color");
});

test("form menjelaskan isian yang salah dan tidak hilang bila gagal disimpan", async ({
  page,
}) => {
  await openProjects(page);
  await page.getByRole("button", { name: "Project baru" }).click();
  const submit = page.getByRole("button", { name: "Buat project" });

  await submit.click();
  await expect(page.getByText("Isi nama project.")).toBeVisible();
  await expect(nameOf(page)).toBeFocused();
  await expect(nameOf(page)).toHaveAttribute("aria-invalid", "true");
  await expect(nameOf(page)).toHaveAccessibleDescription("Isi nama project.");

  await nameOf(page).fill("Kebun");
  await page.getByLabel("Tanggal mulai").fill("2030-02-02");
  await page.getByLabel("Tenggat").fill("2030-02-01");
  await submit.click();
  await expect(page.getByText("Isi nama project.")).toBeHidden();
  await expect(page.getByLabel("Tenggat")).toBeFocused();
  await expect(page.getByLabel("Tenggat")).toHaveAccessibleDescription(
    "Tenggat tidak boleh sebelum tanggal mulai.",
  );
  expect(await readProjects(page)).toHaveLength(0);

  await page.getByLabel("Tenggat").fill("2030-02-02");
  // Project baru ditulis dengan `add`, bukan `put`.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- dipulihkan di bawah
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = () => {
      IDBObjectStore.prototype.add = original;
      throw new DOMException("Simulasi", "UnknownError");
    };
  });
  await submit.click();
  await expect(formOf(page).getByRole("alert")).toContainText("gagal diakses");
  await expect(nameOf(page)).toHaveValue("Kebun");
  await submit.click();
  await expect(headingOf(page)).toHaveText("Kebun");
});

test("daftar memisahkan arsip dan menghitung tugas yang belum selesai", async ({
  page,
}) => {
  await createProject(page, "Zebra");
  await createProject(page, "atap");
  await addTasks(page, ["Genteng", "Talang"]);
  await checkboxOf(page, "Talang").click();
  await expectTasks(page, ["Genteng"]);
  await page.getByRole("link", { name: "Semua project" }).click();
  await expect(projectLinks(page)).toHaveText(["atap", "Zebra"]);
  const items = page.locator(".note-item");
  await expect(items.first()).toContainText("1 tugas terbuka");
  await expect(items.last()).toContainText("Tidak ada tugas terbuka");

  await chooseFromMenu(page, "Tindakan untuk atap", "Arsipkan");
  await expect(projectLinks(page)).toHaveText(["Zebra"]);
  // Project arsip tidak lagi ditawarkan, tetapi tugasnya tetap menunjuk ke sana.
  await openTasks(page);
  await expect(projectSelect(page).locator("option")).toHaveText([
    "Semua project",
    "Tanpa project",
    "Zebra",
  ]);
  await expect(page.getByRole("link", { name: "atap" })).toBeVisible();

  await openProjects(page);
  await page.getByRole("button", { name: "Arsip", exact: true }).click();
  await expect(projectLinks(page)).toHaveText(["atap"]);
  await chooseFromMenu(page, "Tindakan untuk atap", "Pulihkan dari arsip");
  await expect(page.getByText("Arsip kosong")).toBeVisible();
  await page.getByRole("button", { name: "Berjalan" }).click();
  await expect(projectLinks(page)).toHaveText(["atap", "Zebra"]);
});

test("halaman project menampilkan tugas dan catatannya", async ({ page }) => {
  await createNote(page, "Ukuran kamar");
  await expectSaved(page);
  await createProject(page, "Renovasi");
  await expect(page.getByText("Belum ada catatan di project ini.")).toBeVisible();
  await addTasks(page, ["Beli cat"]);
  const [project] = await readProjects(page);
  const [task] = (await readStore(page, "tasks")) as Task[];
  expect(task?.projectId).toBe(project?.id);

  await page.getByRole("button", { name: "Masukkan catatan yang ada…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ukuran kamar" }).click();
  const notes = page.getByRole("region", { name: "Catatan" });
  await expect(notes.getByRole("link")).toHaveText(["Ukuran kamar"]);

  await page.getByRole("button", { name: "Catatan baru" }).click();
  await expect(titleOf(page)).toBeFocused();
  await page.keyboard.type("Warna dinding");
  await expect(projectSelect(page).locator("option:checked")).toHaveText("Renovasi");
  await expectSaved(page);
  await page.getByRole("link", { name: "Buka project" }).click();
  await expect(headingOf(page)).toHaveText("Renovasi");
  await page.reload();
  await expect(notes.getByRole("link")).toHaveText(["Warna dinding", "Ukuran kamar"]);
  await expectTasks(page, ["Beli cat"]);

  await chooseFromMenu(notes, "Tindakan untuk Warna dinding", "Keluarkan dari project");
  await expect(notes.getByRole("link")).toHaveText(["Ukuran kamar"]);
});

test("menghapus project hanya melepas tugas dan catatannya", async ({ page }) => {
  await createProject(page, "Renovasi");
  await addTasks(page, ["Beli cat"]);
  await page.getByRole("button", { name: "Catatan baru" }).click();
  await expect(titleOf(page)).toBeFocused();
  await page.keyboard.type("Warna dinding");
  await expectSaved(page);
  await openProjects(page);

  await chooseFromMenu(page, "Tindakan untuk Renovasi", "Hapus…");
  await expect(page.getByText(/Tugas dan catatannya tetap ada/)).toBeVisible();
  await page.getByRole("button", { name: "Hapus project" }).click();
  await expect(page.getByText("Belum ada project")).toBeVisible();
  await expect(headingOf(page)).toBeFocused();

  const [task] = (await readStore(page, "tasks")) as Task[];
  const [note] = (await readStore(page, "pages")) as Note[];
  expect(task).toMatchObject({ title: "Beli cat" });
  expect(task).not.toHaveProperty("projectId");
  expect(note).toMatchObject({ title: "Warna dinding" });
  expect(note).not.toHaveProperty("projectId");
  await openTasks(page);
  await expectTasks(page, ["Beli cat"]);
});

test("menghapus dari halamannya kembali ke daftar project", async ({ page }) => {
  await createProject(page, "Sementara");
  await chooseFromMenu(page, "Tindakan untuk project ini", "Hapus…");
  await page.getByRole("button", { name: "Hapus project" }).click();
  await expect(headingOf(page)).toHaveText("Project");
  await expect(page.getByText("Belum ada project")).toBeVisible();
});

test("alamat project yang tidak ada dijelaskan", async ({ page }) => {
  await page.goto("/#/projects/tidak-ada");
  await expect(headingOf(page)).toHaveText("Project tidak ditemukan");
  await expect(page).toHaveTitle("Project tidak ditemukan · Personal Workspace");
  await page.getByRole("link", { name: "Semua project" }).click();
  await expect(headingOf(page)).toHaveText("Project");
});

test("catatan dapat dipindah project dan memiliki tugas terkait", async ({ page }) => {
  await createProject(page, "Renovasi");
  await createNote(page, "Rapat tukang");
  await projectSelect(page).selectOption("Renovasi");
  await expectSaved(page);
  await addTasks(page, ["Kirim gambar"], "Tambah tugas terkait");
  const [project] = await readProjects(page);
  const [note] = (await readStore(page, "pages")) as Note[];
  const [task] = (await readStore(page, "tasks")) as Task[];
  expect(note?.projectId).toBe(project?.id);
  expect(task).toMatchObject({ pageId: note?.id, projectId: project?.id });

  await page.reload();
  await expect(projectSelect(page).locator("option:checked")).toHaveText("Renovasi");
  await expectTasks(page, ["Kirim gambar"]);
  await checkboxOf(page, "Kirim gambar").click();
  await expect(checkboxOf(page, "Kirim gambar")).toBeChecked();

  await projectSelect(page).selectOption("Tanpa project");
  await expect(page.getByRole("link", { name: "Buka project" })).toBeHidden();
  await expect
    .poll(async () => (await readStore(page, "pages"))[0])
    .not.toHaveProperty("projectId");
});

test("mengedit catatan tidak terganggu saat project dan tugasnya berubah", async ({
  page,
  context,
}) => {
  await createProject(page, "Renovasi");
  await createNote(page, "Rapat");
  await projectSelect(page).selectOption("Renovasi");
  await expectSaved(page);
  const other = await context.newPage();
  await openProjects(other);
  await chooseFromMenu(other, "Tindakan untuk Renovasi", "Hapus…");
  await other.getByRole("button", { name: "Hapus project" }).click();

  await expect(projectSelect(page).locator("option:checked")).toHaveText("Tanpa project");
  await titleOf(page).fill("Rapat besar");
  await expectSaved(page);
  await expect(page.getByText("Catatan ini diubah di tab lain")).toBeHidden();
});

test("tab lain mengikuti perubahan project", async ({ page, context }) => {
  await createProject(page, "Renovasi");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(headingOf(other)).toHaveText("Renovasi");

  await addTasks(page, ["Beli cat"]);
  await expectTasks(other, ["Beli cat"]);
  await chooseFromMenu(page, "Tindakan untuk project ini", "Ubah…");
  await nameOf(page).fill("Renovasi dapur");
  await page.keyboard.press("Enter");
  await expect(headingOf(other)).toHaveText("Renovasi dapur");

  await openProjects(page);
  await chooseFromMenu(page, "Tindakan untuk Renovasi dapur", "Hapus…");
  await page.getByRole("button", { name: "Hapus project" }).click();
  await expect(headingOf(other)).toHaveText("Project tidak ditemukan");
});

test("perubahan project yang gagal disimpan tidak menutup form", async ({ page }) => {
  await createProject(page, "Renovasi");
  await breakSaving(page, "projects");
  await chooseFromMenu(page, "Tindakan untuk project ini", "Ubah…");
  await nameOf(page).fill("Renovasi dapur");
  await page.getByRole("button", { name: "Simpan perubahan" }).click();
  await expect(formOf(page).getByRole("alert")).toContainText("gagal diakses");
  await expect(nameOf(page)).toHaveValue("Renovasi dapur");

  await restoreSaving(page);
  await page.getByRole("button", { name: "Simpan perubahan" }).click();
  await expect(headingOf(page)).toHaveText("Renovasi dapur");
});

test("project dapat dibuat hanya dengan keyboard", async ({ page }) => {
  await openProjects(page);
  await page.getByRole("button", { name: "Project baru" }).focus();
  await page.keyboard.press("Enter");
  await expect(nameOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(formOf(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Project baru" })).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(nameOf(page)).toBeFocused();
  await page.keyboard.type("Kebun");
  await page.keyboard.press("Enter");
  await expect(headingOf(page)).toHaveText("Kebun");
  // Judul halaman terfokus walaupun datanya baru dimuat setelah berpindah.
  await expect(headingOf(page)).toBeFocused();
});

test.describe("layar 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("daftar, form, dan halaman project tidak meluber", async ({ page }) => {
    const long = "Pertanggungjawabanpelaksanaananggarandepartemen2026";
    await openProjects(page);
    await page.getByRole("button", { name: "Project baru" }).click();
    expect(await overflowOf(page)).toBe(0);
    await nameOf(page).fill(long);
    await page.getByLabel("Deskripsi").fill(`${long}${long}`);
    await page.getByLabel("Tanggal mulai").fill("2030-01-05");
    await page.getByLabel("Tenggat").fill("2030-03-01");
    await page.getByRole("radio", { name: "Biru" }).check();
    await page.getByRole("button", { name: "Buat project" }).click();
    await expect(headingOf(page)).toHaveText(long);
    await addTasks(page, [long]);
    expect(await overflowOf(page)).toBe(0);

    await page.getByRole("button", { name: "Catatan baru" }).click();
    await titleOf(page).fill(long);
    await expectSaved(page);
    await addTasks(page, ["Terkait"], "Tambah tugas terkait");
    expect(await overflowOf(page)).toBe(0);

    await openProjects(page);
    await expect(projectLinks(page)).toHaveText([long]);
    expect(await overflowOf(page)).toBe(0);
  });
});
