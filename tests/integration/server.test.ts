import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { openBackup } from "@/infrastructure/backup/open-backup";
import { SYNC_PROTOCOL, type PushChange } from "@/modules/sync/model/protocol";
import { AttachmentFiles } from "../../server/src/attachment-files";
import { SyncDatabase } from "../../server/src/sync-database";
import {
  PASSWORD,
  signedIn,
  startServer,
  temporaryFolder,
  TestClient,
} from "./server-support";
import { newTask } from "./support";

const DAY = 24 * 60 * 60 * 1000;

const taskRow = (title = "Beli cat", id: string = crypto.randomUUID()) => ({
  ...newTask({ title }),
  id,
  createdAt: 1,
  updatedAt: 1,
  rev: 1,
});
const save = (row: { id: string; title?: string }, base = 0): PushChange => ({
  store: "tasks",
  key: row.id,
  base,
  row,
});
const remove = (key: string, base: number): PushChange => ({
  store: "tasks",
  key,
  base,
  row: null,
});

describe("masuk", () => {
  it("menolak semua data sebelum masuk", async () => {
    const client = new TestClient(await startServer());
    const id = crypto.randomUUID();
    const responses = await Promise.all([
      client.fetch("/api/changes?since=0"),
      client.post("/api/changes", { changes: [] }),
      client.fetch("/api/attachments"),
      client.fetch(`/api/attachments/${id}`),
      client.fetch(`/api/attachments/${id}`, { method: "PUT", body: "x" }),
      client.fetch("/api/events"),
      client.fetch("/api/session", { method: "DELETE" }),
    ]);
    expect(responses.map(({ status }) => status)).toEqual(Array(7).fill(401));
    expect(await (await client.fetch("/api/session")).json()).toEqual({
      protocol: SYNC_PROTOCOL,
      isSignedIn: false,
    });
  });

  it("memberi cookie yang tidak terbaca skrip, dan mencabutnya saat keluar", async () => {
    const client = new TestClient(await startServer());
    const response = await client.signIn();
    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/; HttpOnly; SameSite=Strict$/);

    const secure = await client.fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-proto": "https" },
      body: JSON.stringify({ password: PASSWORD }),
    });
    expect(secure.headers.get("set-cookie")).toMatch(/; Secure$/);

    const active = client.cookie;
    expect((await client.fetch("/api/changes?since=0")).status).toBe(200);
    await client.fetch("/api/session", { method: "DELETE" });
    client.cookie = active;
    expect((await client.fetch("/api/changes?since=0")).status).toBe(401);
  });

  it("membatasi percobaan yang salah, juga yang dikirim bersamaan", async () => {
    let now = Date.now();
    const client = new TestClient(await startServer({ clock: () => now }));
    const attempts = await Promise.all(
      Array.from({ length: 14 }, () => client.signIn("salah sekali")),
    );
    const statuses = attempts.map(({ status }) => status);
    expect(statuses.filter((status) => status === 403)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(4);

    const blocked = await client.signIn();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(800);
    now += 15 * 60 * 1000;
    expect((await client.signIn()).status).toBe(204);
  });

  it("mengakhiri sesi yang lama tidak dipakai, dan semua sesi saat kata sandi diganti", async () => {
    let now = Date.now();
    const server = await startServer({ clock: () => now });
    const [active, idle] = [signedIn(server), signedIn(server)];
    const statusOf = async (client: TestClient) =>
      (await client.fetch("/api/changes?since=0")).status;
    now += 60 * DAY;
    expect(await statusOf(active)).toBe(200);
    now += 60 * DAY;
    expect(await statusOf(active)).toBe(200);
    expect(await statusOf(idle)).toBe(401);

    await server.auth.setPassword("kata sandi baru");
    expect(await statusOf(active)).toBe(401);
    expect((await active.signIn()).status).toBe(403);
    expect((await active.signIn("kata sandi baru")).status).toBe(204);
  });

  it("tidak menyimpan kata sandi maupun token dalam bentuk aslinya", async () => {
    const server = await startServer();
    const client = signedIn(server);
    const token = client.cookie.split("=")[1] ?? "";
    await server.close();
    for (const name of await readdir(server.data)) {
      const path = join(server.data, name);
      if (!(await stat(path)).isFile()) continue;
      const content = await readFile(path, "latin1");
      expect(content).not.toContain(PASSWORD);
      expect(content).not.toContain(token);
    }
  });
});

describe("batas permintaan", () => {
  it("menolak permintaan dari situs lain dan versi yang tidak cocok", async () => {
    const client = signedIn(await startServer());
    const statusOf = async (headers: Record<string, string>) =>
      (await client.fetch("/api/changes?since=0", { headers })).status;
    expect(await statusOf({ "sec-fetch-site": "cross-site" })).toBe(403);
    expect(await statusOf({ "sec-fetch-site": "same-site" })).toBe(403);
    expect(await statusOf({ "sec-fetch-site": "same-origin" })).toBe(200);
    expect(await statusOf({ "x-workspace-protocol": "1" })).toBe(426);
    expect(await statusOf({ "x-workspace-device": "bukan-id" })).toBe(400);
  });

  it("menolak isian yang tidak dikenal", async () => {
    const client = signedIn(await startServer());
    const statusOf = async (body: string, type = "application/json") =>
      (
        await client.fetch("/api/changes", {
          method: "POST",
          headers: { "content-type": type },
          body,
        })
      ).status;
    expect(await statusOf('{"changes":[]}', "text/plain")).toBe(415);
    expect(await statusOf("{")).toBe(400);
    expect(await statusOf('{"changes":[{"store":"settings"}]}')).toBe(400);
    expect(await statusOf('{"changes":[]}')).toBe(200);
    expect((await client.fetch("/api/changes?since=-1")).status).toBe(400);
    expect((await client.fetch("/api/changes?since=abc")).status).toBe(400);
  });

  it("hanya menyajikan file aplikasi", async () => {
    const server = await startServer();
    await writeFile(join(server.data, "rahasia.txt"), "rahasia");
    const index = await fetch(server.url);
    expect(await index.text()).toContain("Aplikasi uji");
    expect(index.headers.get("cache-control")).toBe("no-cache");
    expect(index.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    const asset = await fetch(`${server.url}/assets/main-abc123.js`);
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect((await fetch(server.url, { method: "POST" })).status).toBe(405);

    // `fetch` merapikan `..` sendiri, jadi jalurnya dikirim apa adanya.
    const rawStatus = (path: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const { port } = server;
        httpRequest({ port, path, host: "127.0.0.1" }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
          .on("error", reject)
          .end();
      });
    for (const path of [
      "/../package.json",
      "/%2e%2e/package.json",
      "/assets/..%2f..%2fserver.test.ts",
      "//etc/passwd",
      "/assets",
    ]) {
      expect(await rawStatus(path), path).toBe(404);
    }
  });
});

describe("perubahan", () => {
  it("mengirim yang dibuat satu perangkat ke perangkat lain saja", async () => {
    const server = await startServer();
    const [phone, laptop] = [signedIn(server), signedIn(server)];
    const row = taskRow();
    const { results, serverId } = await phone.push([save(row)]);
    expect(results).toEqual([{ status: "saved", seq: 1 }]);

    const pulled = await laptop.pull();
    expect(pulled).toMatchObject({ serverId, seq: 1, hasMore: false });
    expect(pulled.changes).toEqual([
      {
        store: "tasks",
        key: row.id,
        seq: 1,
        row: { ...row, workspaceId: server.database.workspace.id },
      },
    ]);
    expect(await phone.pull()).toMatchObject({ seq: 1, changes: [] });

    await laptop.push([remove(row.id, 1)]);
    expect((await phone.pull(1)).changes).toEqual([
      { store: "tasks", key: row.id, seq: 2, row: null },
    ]);
    // `since` 0 juga dipakai perangkat yang bergabung saat server masih kosong.
    expect((await phone.pull()).changes).toMatchObject([{ key: row.id, row: null }]);
  });

  it("menolak perubahan atas versi lama dan memberi versi terbarunya", async () => {
    const server = await startServer();
    const [phone, laptop] = [signedIn(server), signedIn(server)];
    const row = taskRow();
    await phone.push([save(row)]);
    await laptop.push([save({ ...row, title: "Dari laptop" }, 1)]);
    const late = save({ ...row, title: "Dari ponsel" }, 1);
    expect((await phone.push([late])).results).toMatchObject([
      { status: "conflict", seq: 2, isOwn: false, row: { title: "Dari laptop" } },
    ]);
    expect((await laptop.push([late])).results).toMatchObject([{ isOwn: true }]);
    expect((await phone.push([save(row)])).results).toMatchObject([
      { status: "conflict", seq: 2 },
    ]);
  });

  it("menolak satu record yang rusak tanpa menahan yang lain", async () => {
    const client = signedIn(await startServer());
    const good = taskRow();
    const results = await client.push([
      save({ ...taskRow(), status: "aneh" } as never),
      save(good),
      { ...save(taskRow()), key: crypto.randomUUID() },
    ]);
    expect(results.results.map(({ status }) => status)).toEqual([
      "invalid",
      "saved",
      "invalid",
    ]);
    expect((await client.pull()).seq).toBe(1);
  });

  it("menyimpan semuanya atau tidak sama sekali bila diminta", async () => {
    const server = await startServer();
    const client = signedIn(server);
    const row = taskRow();
    const { results } = await client.push([save(row), save(taskRow(), 5)], true);
    expect(results.map(({ status }) => status)).toEqual(["saved", "conflict"]);
    expect(server.database.seq).toBe(0);
    await client.push([save(row), save(taskRow())], true);
    expect(server.database.seq).toBe(2);
  });

  it("membagi data yang banyak menjadi beberapa jawaban tanpa ada yang terlewat", async () => {
    const server = await startServer();
    const [writer, reader] = [signedIn(server), signedIn(server)];
    const rows = Array.from({ length: 2300 }, (_, index) => taskRow(`Tugas ${index}`));
    await writer.push(rows.map((row) => save(row)));
    const titles: unknown[] = [];
    let since = 0;
    let replies = 0;
    for (let hasMore = true; hasMore; replies += 1) {
      const reply = await reader.pull(since);
      titles.push(...reply.changes.map(({ row }) => row?.title));
      ({ seq: since, hasMore } = reply);
    }
    expect(replies).toBe(3);
    expect(titles).toEqual(rows.map(({ title }) => title));
  });

  it("tetap ada setelah server dijalankan ulang", async () => {
    const first = await startServer();
    const client = signedIn(first);
    await client.push([save(taskRow())]);
    const { serverId } = await client.pull();
    await first.close();

    const second = await startServer({ folder: first.data, port: first.port });
    expect(second.database.serverId).toBe(serverId);
    expect(second.database.seq).toBe(1);
    expect((await client.pull()).serverId).toBe(serverId);
  });

  it("memberi tahu perangkat lain lewat sambungan yang terbuka", async () => {
    const server = await startServer();
    const [phone, laptop] = [signedIn(server), signedIn(server)];
    const listen = async (client: TestClient) => {
      const response = await client.fetch(`/api/events?device=${client.device}`);
      const reader = (response.body ?? new ReadableStream()).getReader();
      let text = "";
      void (async () => {
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader
            .read()
            .catch(() => ({ done: true, value: undefined }));
          if (done) return;
          text += decoder.decode(value);
        }
      })();
      return () => text;
    };
    const [onPhone, onLaptop] = [await listen(phone), await listen(laptop)];
    await phone.push([save(taskRow())]);
    await expect.poll(onLaptop).toContain("data: 1\n\n");
    expect(onPhone()).not.toContain("data:");
  });

  it("menolak data dari server versi yang lebih baru", async () => {
    const path = join(await temporaryFolder(), "workspace.sqlite");
    new SyncDatabase(path).close();
    const { DatabaseSync } = await import("node:sqlite");
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    expect(() => new SyncDatabase(path)).toThrow("lebih baru");
  });
});

describe("lampiran", () => {
  const upload = (
    client: TestClient,
    id: string,
    body: string | Uint8Array<ArrayBuffer>,
  ) => client.fetch(`/api/attachments/${id}`, { method: "PUT", body });

  it("menyimpan isinya sekali dan tidak pernah menimpanya", async () => {
    const client = signedIn(await startServer());
    const id = crypto.randomUUID();
    expect((await upload(client, id, "isi asli")).status).toBe(204);
    expect((await upload(client, id, "ditimpa")).status).toBe(204);
    const response = await client.fetch(`/api/attachments/${id}`);
    expect(await response.text()).toBe("isi asli");
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toBe("attachment");
    expect(await (await client.fetch("/api/attachments")).json()).toEqual([id]);
    const missing = await client.fetch(`/api/attachments/${crypto.randomUUID()}`);
    expect(missing.status).toBe(404);
  });

  it("tidak terganggu perintah lain yang membuka data yang sama", async () => {
    const folder = join(await temporaryFolder(), "attachments");
    const files = new AttachmentFiles(folder);
    await files.prepare();
    const id = crypto.randomUUID();
    const content = new PassThrough();
    const writing = files.write(id, content);
    content.write("setengah");
    await expect.poll(() => readdir(folder)).toHaveLength(1);
    // Misalnya `npm run server -- backup`.
    await new AttachmentFiles(folder).prepare();
    content.end(" lagi");
    await writing;
    expect(await readFile(join(folder, id), "utf8")).toBe("setengah lagi");

    await writeFile(join(folder, "terputus.tmp"), "x");
    await files.removeLeftovers();
    expect(await readdir(folder)).toEqual([id]);
  });

  it("menolak yang terlalu besar, ID yang salah, dan membuang unggahan yang terputus", async () => {
    const server = await startServer();
    const client = signedIn(server);
    expect((await client.fetch("/api/attachments/..%2Fworkspace.sqlite")).status).toBe(
      404,
    );
    const large = await upload(
      client,
      crypto.randomUUID(),
      new Uint8Array(25 * 1024 * 1024 + 1),
    ).catch(() => undefined);
    // Server boleh memutus sambungan sebelum semua isinya terkirim.
    if (large) expect(large.status).toBe(413);

    const id = crypto.randomUUID();
    await new Promise<void>((resolve) => {
      const upload = httpRequest({
        port: server.port,
        host: "127.0.0.1",
        method: "PUT",
        path: `/api/attachments/${id}`,
        headers: {
          cookie: client.cookie,
          "x-workspace-protocol": String(SYNC_PROTOCOL),
          "x-workspace-device": client.device,
          "content-length": 1000,
        },
      });
      upload.on("error", () => {
        resolve();
      });
      upload.write("sebagian", () =>
        setTimeout(() => upload.destroy(new Error("putus")), 50),
      );
    });
    await expect.poll(() => readdir(join(server.data, "attachments"))).toEqual([]);
    expect((await client.fetch(`/api/attachments/${id}`)).status).toBe(404);
  });

  it("baru membersihkan file 30 hari setelah lampirannya dihapus", async () => {
    let now = Date.now();
    const server = await startServer({ clock: () => now });
    const client = signedIn(server);
    const [kept, deleted, unowned] = [1, 2, 3].map(() => crypto.randomUUID()) as [
      string,
      string,
      string,
    ];
    for (const id of [kept, deleted, unowned]) await upload(client, id, id);
    const row = (id: string) => ({
      store: "attachments" as const,
      key: id,
      base: 0,
      row: { ...taskRow("", id), name: "a.txt", mimeType: "text/plain", size: 36 },
    });
    expect((await client.push([row(kept), row(deleted)])).results).toMatchObject([
      { status: "saved" },
      { status: "saved" },
    ]);
    await client.push([{ ...row(deleted), base: 2, row: null }]);
    const prune = () => {
      const cutoff = now - 30 * DAY;
      return server.files.prune(server.database.listKeptAttachments(cutoff), cutoff);
    };
    expect(await prune()).toBe(0);
    now += 31 * DAY;
    expect(await prune()).toBe(2);
    expect(await server.files.list()).toEqual([kept]);
  });
});

describe("backup", () => {
  const backupsIn = async (folder: string) =>
    (await readdir(join(folder, "backups")).catch(() => [])).sort();

  it("menghasilkan file yang dapat dibuka aplikasi", async () => {
    const server = await startServer();
    const client = signedIn(server);
    const row = taskRow("Dicadangkan");
    const id = crypto.randomUUID();
    await client.fetch(`/api/attachments/${id}`, { method: "PUT", body: "gambar" });
    await client.push([
      save(row),
      {
        store: "attachments",
        key: id,
        base: 0,
        row: { ...taskRow("", id), name: "a.txt", mimeType: "text/plain", size: 6 },
      },
    ]);
    const path = join(server.data, "sekarang.zip");
    await server.backups.createAt(path);
    const backup = await openBackup(new Blob([await readFile(path)]), () => undefined);
    expect(backup.rows.tasks).toMatchObject([{ id: row.id, title: "Dicadangkan" }]);
    expect(backup.rows.workspaces).toMatchObject([{ id: server.database.workspace.id }]);
    expect(await (await backup.readAttachment(id)).blob.text()).toBe("gambar");
  });

  it("dapat diunduh setelah masuk, tanpa meninggalkan salinan di server", async () => {
    const server = await startServer();
    const client = signedIn(server);
    await client.push([save(taskRow("Diunduh"))]);
    expect((await new TestClient(server).fetch("/api/backup")).status).toBe(401);
    const response = await client.fetch("/api/backup");
    expect(response.headers.get("content-type")).toBe("application/zip");
    const backup = await openBackup(await response.blob(), () => undefined);
    expect(backup.rows.tasks).toMatchObject([{ title: "Diunduh" }]);
    await vi.waitFor(async () => {
      expect(await backupsIn(server.data)).toEqual([]);
    });
  });

  it("membersihkan sisa penulisan yang terputus", async () => {
    let now = Date.now();
    const server = await startServer({ clock: () => now });
    const client = signedIn(server);
    await client.push([save(taskRow())]);
    await mkdir(join(server.data, "backups"));
    await writeFile(join(server.data, "backups/terputus.zip.1234.tmp"), "x");
    expect(await server.backups.createDaily()).toBe(true);
    expect(await backupsIn(server.data)).toContain("terputus.zip.1234.tmp");
    now += 2 * DAY;
    await client.push([save(taskRow())]);
    await server.backups.createDaily();
    expect(await backupsIn(server.data)).not.toContain("terputus.zip.1234.tmp");
  });

  it("dibuat sekali sehari bila ada perubahan, dan hanya menyimpan 14 terakhir", async () => {
    let now = new Date(2026, 0, 1, 9).getTime();
    const server = await startServer({ clock: () => now });
    const client = signedIn(server);
    expect(await server.backups.createDaily()).toBe(false);
    await client.push([save(taskRow())]);
    expect(await server.backups.createDaily()).toBe(true);
    await client.push([save(taskRow())]);
    expect(await server.backups.createDaily()).toBe(false);
    now += DAY;
    expect(await server.backups.createDaily()).toBe(true);
    now += DAY;
    expect(await server.backups.createDaily()).toBe(false);
    expect(await backupsIn(server.data)).toEqual([
      "personal-workspace-2026-01-01.zip",
      "personal-workspace-2026-01-02.zip",
    ]);
    expect(await client.pull()).toMatchObject({ lastBackupAt: now - DAY });

    for (let day = 0; day < 16; day += 1) {
      now += DAY;
      await client.push([save(taskRow())]);
      await server.backups.createDaily();
    }
    const kept = await backupsIn(server.data);
    expect(kept).toHaveLength(14);
    expect(kept[0]).toBe("personal-workspace-2026-01-06.zip");
  });

  it("menyalin data dulu sebelum penghapusan besar", async () => {
    const server = await startServer();
    const client = signedIn(server);
    const rows = Array.from({ length: 60 }, () => taskRow());
    await client.push(rows.map((row) => save(row)));
    const deletions = rows.map(({ id }, index) => remove(id, index + 1));
    await client.push(deletions.slice(0, 10));
    expect(await backupsIn(server.data)).toEqual([]);
    await client.push(deletions.slice(10));
    const [name = ""] = await backupsIn(server.data);
    expect(name).toMatch(/^personal-workspace-sebelum-hapus-/);
    const content = await readFile(join(server.data, "backups", name));
    const backup = await openBackup(new Blob([content]), () => undefined);
    expect(backup.rows.tasks).toHaveLength(50);
  });
});
