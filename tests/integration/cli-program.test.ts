import { execFile, execFileSync } from "node:child_process";
import {
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it as base, vi } from "vitest";
import { version } from "../../package.json";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import { PASSWORD, signedIn, startServer, type TestServer } from "./server-support";
import { newTask, openTestDatabase } from "./support";

/** Program yang sebenarnya, dijalankan sebagai proses terpisah pada file sungguhan. */

const ROOT = join(import.meta.dirname, "../..");
const PROGRAM = join(ROOT, "dist-cli/main.js");
const FIXTURE = join(ROOT, "tests/fixtures/backup-v1.zip");

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  execFileSync("npm", ["run", "build:cli"], {
    cwd: ROOT,
    stdio: "ignore",
    shell: process.platform === "win32",
  });
}, 60_000);

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

interface Reply {
  ok: boolean;
  data: unknown;
  error: { code: string };
  notices?: string[];
}

/** Folder kerja dan pengaturan CLI yang terpisah untuk setiap test. */
class Sandbox {
  constructor(readonly folder: string) {}

  readonly pathOf = (name: string): string => join(this.folder, name);

  readonly cli = (
    args: string[],
    stdin = "",
    extra: NodeJS.ProcessEnv = {},
  ): Promise<Result> =>
    new Promise((resolve) => {
      const env = {
        ...process.env,
        PERSONAL_WORKSPACE_CLI_HOME: this.pathOf("home"),
        ...extra,
      };
      const child = execFile(
        process.execPath,
        [PROGRAM, ...args],
        { cwd: this.folder, env },
        (_error, stdout, stderr) => {
          resolve({ code: child.exitCode ?? -1, stdout, stderr });
        },
      );
      child.stdin?.end(stdin);
    });

  readonly json = async (...args: string[]): Promise<Reply> =>
    JSON.parse((await this.cli([...args, "--json"])).stdout) as Reply;

  /** Membuka file seperti yang dilakukan aplikasi sebelum memulihkannya. */
  readonly openInApp = async (name: string) => {
    const storage = new IdbBackupStorage(await openTestDatabase());
    return storage.open(new Blob([await readFile(this.pathOf(name))]), () => undefined);
  };
}

const it = base.extend<{ sandbox: Sandbox; server: TestServer }>({
  // eslint-disable-next-line no-empty-pattern -- bentuk yang diwajibkan Vitest
  server: async ({}, use) => {
    const cleanups: (() => Promise<void>)[] = [];
    await use(await startServer({ onCleanup: (cleanup) => cleanups.push(cleanup) }));
    for (const cleanup of cleanups.reverse()) await cleanup();
  },
  // eslint-disable-next-line no-empty-pattern -- bentuk yang diwajibkan Vitest
  sandbox: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), "cli-"));
    await use(new Sandbox(folder));
    await rm(folder, { recursive: true });
  },
});

/** Menyalin backup dari aplikasi ke folder kerja, lalu memilihnya. */
const useFixture = async ({ pathOf, cli }: Sandbox) => {
  await copyFile(FIXTURE, pathOf("backup.zip"));
  await cli(["use", "backup.zip"]);
};

describe.concurrent("program", () => {
  it("menampilkan versi, bantuan, dan petunjuk saat workspace belum dipilih", async ({
    sandbox,
  }) => {
    const { cli } = sandbox;
    expect((await cli(["--version"])).stdout.trim()).toBe(version);
    expect((await cli(["--help"])).stdout).toContain("task delete <tasks...>");
    expect((await cli(["help", "task", "add"])).stdout).toContain(
      "low|medium|high|urgent",
    );
    const result = await cli(["task", "list"]);
    expect(result).toMatchObject({ code: 1, stdout: "" });
    expect(result.stderr).toContain("use <file.zip>");
    expect(await cli(["tugas"])).toMatchObject({ code: 2 });
  });

  it("membuat file baru yang dapat dibuka aplikasi", async ({ sandbox }) => {
    const { cli, json, openInApp, folder } = sandbox;
    await cli(["new", "baru.zip"]);
    const added = await cli(["task", "add", "Beli cat", "--due", "2026-12-31"]);
    expect(added.stdout).toMatch(/^Dibuat: tugas “Beli cat” \([\da-f]{8}\)\n$/);
    // File ini milik CLI sejak awal, jadi tidak perlu salinan.
    expect((await readdir(folder)).sort()).toEqual(["baru.zip", "home"]);

    const { rows, manifest } = await openInApp("baru.zip");
    expect(rows.tasks).toMatchObject([
      { title: "Beli cat", dueDate: Date.UTC(2026, 11, 31) },
    ]);
    expect(rows.workspaces).toHaveLength(1);
    expect(manifest.appVersion).toBe(version);
    expect(await json("new", "baru.zip")).toMatchObject({
      ok: false,
      error: { code: "file" },
    });
  });

  describe("file backup dari aplikasi", () => {
    it("membaca tanpa mengubah file, dan menyimpan isi asli sebelum perubahan pertama", async ({
      sandbox,
    }) => {
      const { cli, json, pathOf, openInApp } = sandbox;
      const original = await readFile(FIXTURE);
      await useFixture(sandbox);
      await cli(["note", "list"]);
      expect(await readFile(pathOf("backup.zip"))).toEqual(original);

      const reply = await json("project", "add", "Kebun");
      expect(reply.notices?.[0]).toContain("backup.asli.zip");
      expect(await readFile(pathOf("backup.asli.zip"))).toEqual(original);
      expect((await json("project", "add", "Kolam")).notices).toBeUndefined();

      // Selain yang diubah, semuanya sama, termasuk isi lampiran.
      const [before, after] = [
        await openInApp("backup.asli.zip"),
        await openInApp("backup.zip"),
      ];
      expect(after.rows.projects).toHaveLength(before.rows.projects.length + 2);
      for (const store of [
        "pages",
        "tasks",
        "databaseRecords",
        "revisions",
        "settings",
      ] as const) {
        expect(after.rows[store], store).toEqual(before.rows[store]);
      }
      expect(after.manifest.attachments).toEqual(before.manifest.attachments);
      for (const { id } of before.manifest.attachments) {
        const [old, current] = [
          await before.readAttachment(id),
          await after.readAttachment(id),
        ];
        expect(current.checksum).toBe(old.checksum);
      }
      if (process.platform !== "win32") {
        expect((await stat(pathOf("backup.zip"))).mode & 0o077).toBe(0);
      }
    });

    it("meminta persetujuan sebelum menghapus, dan mengembalikannya dengan undo", async ({
      sandbox,
    }) => {
      const { cli, json, folder } = sandbox;
      await useFixture(sandbox);
      const { data } = await json("task", "list", "--all");
      const [task] = data as { id: string; title: string }[];
      const id = task?.id ?? "";

      const refused = await cli(["task", "delete", id]);
      expect(refused).toMatchObject({ code: 3, stdout: "" });
      expect(refused.stderr).toContain("--yes");
      expect(await readdir(folder)).not.toContain("backup.asli.zip");

      expect((await cli(["task", "delete", id, "--yes"])).code).toBe(0);
      expect(await json("task", "get", id)).toMatchObject({
        error: { code: "not_found" },
      });
      expect((await cli(["undo"])).stdout).toContain(`Dikembalikan: task delete ${id}`);
      expect(await json("task", "get", id)).toMatchObject({
        data: { title: task?.title },
      });
      expect((await cli(["redo"])).code).toBe(0);
      expect(await json("task", "get", id)).toMatchObject({ ok: false });
    });

    it("menolak undo setelah filenya diganti di luar CLI", async ({ sandbox }) => {
      const { cli, json, pathOf, folder } = sandbox;
      await useFixture(sandbox);
      await cli(["project", "add", "Kebun"]);
      await copyFile(FIXTURE, pathOf("backup.zip"));
      expect(await json("undo")).toMatchObject({ error: { code: "conflict" } });

      // File pengganti juga disalin dulu, dan riwayat yang lama tidak berlaku lagi.
      await cli(["project", "add", "Kolam"]);
      expect(await readdir(folder)).toContain("backup.asli-2.zip");
      expect(await json("history")).toMatchObject({
        data: [{ command: "project add Kolam" }],
      });
    });

    it("menolak file yang rusak tanpa mengubah pilihan maupun filenya", async ({
      sandbox,
    }) => {
      const { json, pathOf } = sandbox;
      await useFixture(sandbox);
      await writeFile(pathOf("rusak.zip"), "bukan zip");
      expect(await json("use", "rusak.zip")).toMatchObject({ error: { code: "file" } });
      expect(await json("--file", "rusak.zip", "project", "add", "x")).toMatchObject({
        ok: false,
      });
      expect(await readFile(pathOf("rusak.zip"), "utf8")).toBe("bukan zip");
      expect(await json("status")).toMatchObject({
        data: { path: expect.stringContaining("backup.zip") as string },
      });
    });

    it("menyimpan semua perubahan dari beberapa CLI yang berjalan bersamaan", async ({
      sandbox,
    }) => {
      const { cli, json } = sandbox;
      await useFixture(sandbox);
      const names = ["A1", "B2", "C3", "D4"];
      await Promise.all(names.map((name) => cli(["project", "add", name])));
      const { data } = await json("project", "list");
      expect((data as { name: string }[]).map(({ name }) => name)).toEqual(
        expect.arrayContaining(names),
      );
      expect((await json("history")).data).toHaveLength(names.length);
    });
  });

  it("menjalankan beberapa perintah dalam mode interaktif", async ({ sandbox }) => {
    const { cli } = sandbox;
    await cli(["new", "a.zip"]);
    const script = [
      'task add "Beli cat"',
      "# baris ini diabaikan",
      "task done tidak-ada",
      'note add --content "# Rapat"',
      "undo",
      "info",
      "exit",
      "task add Terlewat",
    ].join("\n");
    const { code, stdout } = await cli(["--json"], script);
    const replies = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Reply);
    expect(replies.map(({ ok }) => ok)).toEqual([true, false, true, true, true]);
    expect(replies.at(-1)).toMatchObject({ data: { tasks: 1, notes: 0 } });
    // Program pemanggil tetap tahu bahwa ada perintah yang gagal.
    expect(code).toBe(1);
  });

  it.skipIf(process.platform === "win32").for<[number, string, string]>([
    [
      127,
      "chrome: error while loading shared libraries: libatk-1.0.so.0: cannot open shared object file",
      "pustaka sistem libatk-1.0.so.0 tidak ada",
    ],
    [1, "ERROR:ozone_platform_x11.cc Missing X server or $DISPLAY", "use --browser"],
    [1, "Running as root without --no-sandbox is not supported.", "pengguna biasa"],
    [0, "Opening in existing browser session.", "Tutup jendela itu"],
    [3, "sebab lain", "cli-output.log"],
  ])(
    "menjelaskan mengapa Chrome tidak dapat dibuka: kode %i, %s",
    async ([code, output, message], { sandbox }) => {
      const { cli, pathOf } = sandbox;
      const script = `#!/bin/sh\necho '${output}' >&2\nexit ${code}\n`;
      await writeFile(pathOf("chrome"), script, { mode: 0o755 });
      const result = await cli(["open"], "", { CHROME_PATH: pathOf("chrome") });
      expect(result).toMatchObject({ code: 1, stdout: "" });
      expect(result.stderr).toContain(message);
      // Workspace yang gagal dibuka tidak ikut terpilih.
      expect((await cli(["status"])).stdout).toContain("belum dipilih");
    },
  );

  it("membaca isi catatan dari masukan standar", async ({ sandbox }) => {
    const { cli, json } = sandbox;
    await cli(["new", "a.zip"]);
    await cli(["note", "add", "--content-file", "-"], "# Dari pipa\n\nIsi — é\n");
    expect(await json("note", "get", "dari pipa")).toMatchObject({
      data: { content: "# Dari pipa\n\nIsi — é\n" },
    });
  });

  describe("server", () => {
    const login = `${PASSWORD}\n`;

    it("masuk sekali, lalu mengelola data yang sama dengan perangkat lain", async ({
      sandbox,
      server,
    }) => {
      const { cli, json, pathOf } = sandbox;
      expect(await cli(["info", "--server", server.url])).toMatchObject({ code: 1 });
      expect(await cli(["connect", server.url])).toMatchObject({ code: 1 });
      const wrong = await cli(["connect", server.url, "--password", "-"], "salah\n");
      expect(wrong.stderr).toContain("Kata sandi salah");
      const connected = await cli(["connect", server.url, "--password", "-"], login);
      expect(connected.code).toBe(0);
      const file = await stat(pathOf("home/logins.json"));
      if (process.platform !== "win32") expect(file.mode & 0o077).toBe(0);

      // Perangkat lain menulis tugas, lalu melihat perubahan dari CLI.
      const phone = signedIn(server);
      const id = crypto.randomUUID();
      const task = {
        ...newTask({ title: "Dari ponsel" }),
        id,
        createdAt: 1,
        updatedAt: 1,
        rev: 1,
      };
      await phone.push([{ store: "tasks", key: id, base: 0, row: task }]);
      expect(await json("task", "done", "dari ponsel")).toMatchObject({
        ok: true,
        changes: [{ action: "updated", id }],
      });
      await json("note", "add", "Dari agen", "--content", "isi");
      const { changes } = await phone.pull();
      expect(changes.map(({ row }) => row)).toMatchObject([
        { title: "Dari ponsel", status: "done" },
        { title: "Dari agen" },
      ]);
      expect(await json("status")).toMatchObject({
        data: { type: "server", url: server.url, undoable: 2 },
      });
      expect(await json("settings", "get")).toMatchObject({ error: { code: "usage" } });
      expect(await json("check")).toMatchObject({ data: { issues: {} } });
    });

    it("mengurungkan penghapusan, tetapi tidak menimpa perubahan perangkat lain", async ({
      sandbox,
      server,
    }) => {
      const { cli, json } = sandbox;
      await cli(["connect", server.url, "--password", "-"], login);
      await json("note", "add", "Penting", "--content", "isi");
      await json("task", "add", "Terkait", "--note", "Penting");
      await json("note", "delete", "Penting", "--yes");
      expect(await json("note", "list")).toMatchObject({ data: [] });
      expect(await json("undo")).toMatchObject({ ok: true });
      expect(await json("task", "get", "Terkait")).toMatchObject({
        data: { note: "Penting" },
      });

      await json("task", "update", "Terkait", "--priority", "high");
      const phone = signedIn(server);
      const { changes } = await phone.pull();
      const task = changes.find(({ store }) => store === "tasks");
      const row = { ...task?.row, title: "Diubah di ponsel" };
      const base = task?.seq ?? 0;
      await phone.push([{ store: "tasks", key: task?.key ?? "", base, row }]);
      expect(await json("undo")).toMatchObject({ error: { code: "conflict" } });
      expect(await json("task", "list")).toMatchObject({
        data: [{ title: "Diubah di ponsel" }],
      });
    });

    it("mengunduh backup, dan meminta masuk lagi setelah keluar", async ({
      sandbox,
      server,
    }) => {
      const { cli, json, openInApp } = sandbox;
      await cli(["connect", server.url, "--password", "-"], login);
      await json("task", "add", "Dicadangkan");
      expect(await json("backup", "salinan.zip")).toMatchObject({ ok: true });
      expect((await openInApp("salinan.zip")).manifest.counts.tasks).toBe(1);

      expect(await json("disconnect")).toMatchObject({ ok: true });
      expect(await json("task", "list")).toMatchObject({ error: { code: "server" } });
      await cli(["connect", server.url, "--password", "-"], login);
      await server.close();
      const { error } = await json("task", "add", "Tidak sampai");
      expect(error.code).toBe("server");
    });

    it("tidak kehilangan perubahan dari beberapa CLI dan perangkat bersamaan", async ({
      sandbox,
      server,
    }) => {
      const { cli, json } = sandbox;
      await cli(["connect", server.url, "--password", "-"], login);
      const phone = signedIn(server);
      const names = ["satu", "dua", "tiga"];
      await Promise.all([
        ...names.map((name) => json("task", "add", `CLI ${name}`)),
        ...names.map((name) => {
          const id = crypto.randomUUID();
          const row = {
            ...newTask({ title: name }),
            id,
            createdAt: 1,
            updatedAt: 1,
            rev: 1,
          };
          return phone.push([{ store: "tasks", key: id, base: 0, row }]);
        }),
      ]);
      const { data } = await json("task", "list");
      expect(data).toHaveLength(6);
    });
  });

  it("menyebut setiap perintah di SKILL.md, agar agen AI tidak memakai yang sudah berubah", async ({
    sandbox,
  }) => {
    const { json } = sandbox;
    const skill = await readFile(
      join(ROOT, "skills/cli-anything-personal-workspace/SKILL.md"),
      "utf8",
    );
    const { data } = await json("help");
    const commands = data as { name: string; options: Record<string, unknown> }[];
    expect(commands.length).toBeGreaterThan(30);
    for (const { name, options } of commands) {
      expect(skill, name).toContain(`\`${name}`);
      for (const option of Object.keys(options))
        expect(skill, `${name} --${option}`).toContain(`--${option}`);
    }
  });
});
