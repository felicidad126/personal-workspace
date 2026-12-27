import { describe, expect, it } from "vitest";
import { InputError, NotFoundError, StaleWriteError } from "@/core/errors";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import { SYNC_STORES } from "@/modules/sync/model/protocol";
import { PageTree } from "@/modules/notes/model/page-tree";
import { plainTextOf } from "@/modules/notes/model/rich-text";
import { startServer } from "./server-support";
import {
  createNetwork,
  openDevice,
  paragraphs,
  syncAll,
  type Device,
} from "./sync-support";

/** Isi semua store tanpa field yang memang berbeda di setiap perangkat. */
async function contentsOf({ db }: Device) {
  const contents: Record<string, unknown[]> = {};
  for (const store of SYNC_STORES) {
    contents[store] = (await db.getAll(store)).map((row) => ({
      ...row,
      workspaceId: "",
      rev: 0,
      updatedAt: 0,
    }));
  }
  return contents;
}

async function twoDevices() {
  const server = await startServer();
  return { server, a: await openDevice(server), b: await openDevice(server) };
}

const titlesOf = async ({ notes }: Device) =>
  (await notes.list()).map(({ title }) => title).sort();

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Tidak ada");
  return value;
};

describe("dua perangkat", () => {
  it("memiliki data yang sama setelah sinkronisasi", async () => {
    const { a, b } = await twoDevices();
    const project = await a.projects.create({ name: "Rumah", status: "active" });
    const note = await a.notes.create({
      title: "Belanja",
      content: paragraphs("Cat"),
      projectId: project.id,
    });
    const task = await a.tasks.create({ title: "Beli cat", pageId: note.id });
    const database = await b.databases.databases.create("Buku");
    await syncAll(a, b);

    expect(await contentsOf(a)).toEqual(await contentsOf(b));
    expect(await b.notes.get(note.id)).toMatchObject({
      title: "Belanja",
      workspaceId: b.workspace.id,
    });
    expect(b.received).toEqual(
      expect.arrayContaining(["project.saved", "page.saved", "task.saved"]),
    );
    expect(a.received).toContain("database.saved");
    expect(a.sync.status).toMatchObject({ phase: "synced", pending: 0, rejected: 0 });

    await b.tasks.update(task.id, { status: "done" });
    await b.notes.delete(note.id);
    await a.databases.databases.delete(database.id);
    await syncAll(a, b);
    expect(await contentsOf(a)).toEqual(await contentsOf(b));
    expect(await titlesOf(a)).toEqual([]);
    expect(must(await a.tasks.get(task.id))).toMatchObject({ status: "done" });
    expect((await a.tasks.get(task.id))?.pageId).toBeUndefined();
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it("menghapus data pertama di perangkat yang bergabung saat server masih kosong", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({ title: "Pertama" });
    await a.sync.syncNow();
    await b.sync.syncNow();
    await b.notes.delete(note.id);
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect(await titlesOf(a)).toEqual([]);
    expect(await contentsOf(a)).toEqual(await contentsOf(b));
  });

  it("tidak mengirim apa pun bila tidak ada yang berubah", async () => {
    const { a, b } = await twoDevices();
    await a.notes.create({ title: "Satu" });
    await syncAll(a, b);
    a.network.requests.length = 0;
    await syncAll(a, b);
    expect(a.network.requests).toEqual(["GET /api/changes", "GET /api/changes"]);
  });

  it("menyimpan pekerjaan offline lalu mengirimnya setelah tersambung", async () => {
    const { a, b } = await twoDevices();
    a.network.isOnline = false;
    await a.notes.create({ title: "Di pesawat" });
    await a.tasks.create({ title: "Juga di pesawat" });
    await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
    expect(a.sync.status).toMatchObject({ phase: "offline", pending: 2 });
    a.network.isOnline = true;
    await syncAll(a, b);
    expect(a.sync.status).toMatchObject({ phase: "synced", pending: 0 });
    expect(await titlesOf(b)).toEqual(["Di pesawat"]);
  });

  it("menemukan perubahan yang dibuat sebelum aplikasi ditutup", async () => {
    const server = await startServer();
    const name = `device-${crypto.randomUUID()}`;
    const network = createNetwork();
    const before = await openDevice(server, { name, network });
    const kept = await before.notes.create({ title: "Lama" });
    const removed = await before.notes.create({ title: "Dihapus" });
    await before.sync.syncNow();
    network.isOnline = false;
    await before.notes.update(kept.id, { pinned: true });
    await before.notes.delete(removed.id);
    await before.notes.create({ title: "Baru" });
    before.sync.close();

    network.isOnline = true;
    const after = await openDevice(server, { name, network, join: false });
    expect(after.sync.hasJoined).toBe(true);
    await after.sync.syncNow();
    const other = await openDevice(server);
    expect(await titlesOf(other)).toEqual(["Baru", "Lama"]);
    expect(await other.notes.get(kept.id)).toMatchObject({ pinned: true });
  });

  it("mengirim ribuan data dalam beberapa permintaan", async () => {
    const { a, server } = await twoDevices();
    const tx = a.sync.db.transaction("tasks", "readwrite");
    for (let index = 0; index < 1500; index += 1) {
      const id = crypto.randomUUID();
      void tx.objectStore("tasks").put({
        id,
        workspaceId: a.workspace.id,
        title: `Tugas ${index}`,
        status: "todo",
        priority: "low",
        position: index,
        createdAt: 1,
        updatedAt: 1,
        rev: 1,
      });
    }
    await tx.done;
    await a.sync.syncNow();
    const rows: number[] = [];
    const device = await openDevice(server, { join: false });
    await device.sync.signIn("kata sandi uji");
    await device.sync.join((count) => rows.push(count));
    expect(rows).toEqual([1000, 1500]);
    expect(await device.tasks.list()).toHaveLength(1500);
  });
});

describe("perubahan di dua tempat", () => {
  async function sharedNote(...texts: string[]) {
    const devices = await twoDevices();
    const { a, b } = devices;
    const note = await a.notes.create({
      title: "Bersama",
      content: paragraphs(...texts),
    });
    await syncAll(a, b);
    return { ...devices, id: note.id };
  }
  const write = async (device: Device, id: string, changes: object) => {
    const note = must(await device.notes.get(id));
    return device.notes.save({ ...note, ...changes });
  };

  it("menggabungkan paragraf dan keterangan yang berbeda", async () => {
    const { a, b, id } = await sharedNote("satu", "dua", "tiga");
    await write(a, id, { content: paragraphs("satu!", "dua", "tiga"), tags: ["rumah"] });
    await write(b, id, {
      content: paragraphs("satu", "dua", "tiga", "empat"),
      title: "Judul baru",
    });
    await syncAll(a, b);
    for (const device of [a, b]) {
      expect(await device.notes.list()).toMatchObject([
        {
          title: "Judul baru",
          tags: ["rumah"],
          content: paragraphs("satu!", "dua", "tiga", "empat"),
        },
      ]);
      expect(device.copies).toEqual([]);
    }
  });

  it("menyimpan kedua versi bila paragraf yang sama diubah", async () => {
    const { a, b, id } = await sharedNote("satu");
    await write(a, id, { content: paragraphs("dari a") });
    await write(b, id, { content: paragraphs("dari b") });
    await syncAll(a, b);
    expect(b.copies).toEqual(["Bersama (versi lain)"]);
    expect(a.copies).toEqual([]);
    for (const device of [a, b]) {
      expect(plainTextOf(must(await device.notes.get(id)).content)).toBe("dari a");
      const copy = (await device.notes.list()).find((note) => note.id !== id);
      expect(copy).toMatchObject({
        title: "Bersama (versi lain)",
        content: paragraphs("dari b"),
      });
      expect(await device.notes.list()).toHaveLength(2);
    }
  });

  it("menggabungkan field tugas, dan status selalu cocok dengan waktu selesainya", async () => {
    const { a, b } = await twoDevices();
    const { id } = await a.tasks.create({ title: "Cat" });
    await syncAll(a, b);
    await a.tasks.update(id, { status: "done" });
    await b.tasks.update(id, { title: "Cat tembok", priority: "high" });
    await syncAll(a, b);
    for (const { tasks } of [a, b]) {
      const task = must(await tasks.get(id));
      expect(task).toMatchObject({
        title: "Cat tembok",
        priority: "high",
        status: "done",
      });
      expect(task.completedAt).toBeTypeOf("number");
    }
    await a.tasks.update(id, { status: "todo" });
    await b.tasks.update(id, { status: "cancelled" });
    await syncAll(a, b);
    expect(await a.tasks.get(id)).toEqual({
      ...(await b.tasks.get(id)),
      workspaceId: a.workspace.id,
      rev: expect.any(Number) as number,
    });
    expect((await a.tasks.get(id))?.completedAt).toBeUndefined();
  });

  it("mempertahankan suntingan bila perangkat lain menghapusnya", async () => {
    for (const editorFirst of [true, false]) {
      const { a, b, id } = await sharedNote("satu");
      await write(a, id, { content: paragraphs("satu", "penting") });
      await b.notes.delete(id);
      await (editorFirst ? syncAll(a, b) : syncAll(b, a));
      for (const { notes } of [a, b]) {
        expect(plainTextOf(must(await notes.get(id)).content)).toContain("penting");
      }
    }
  });

  it("mempertahankan tulisan yang digabung setelah catatannya dihapus di tempat lain", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({
      title: "Bersama",
      content: paragraphs("satu", "dua"),
    });
    await syncAll(a, b);
    const mine = must(await b.notes.get(note.id));
    await b.notes.save({ ...mine, content: paragraphs("satu", "dua, dari b") });
    const other = must(await a.notes.get(note.id));
    await a.notes.save({ ...other, content: paragraphs("satu, dari a", "dua") });
    await a.sync.syncNow();
    // Hasil gabungannya memakai waktu suntingan a, yang sudah dikenal a.
    await b.sync.syncNow();
    await a.notes.delete(note.id);
    await syncAll(a, b);

    for (const { notes } of [a, b]) {
      const { content } = must(await notes.get(note.id));
      expect(content).toEqual(paragraphs("satu, dari a", "dua, dari b"));
    }
  });

  it("menghapus catatan yang hanya kehilangan project-nya di perangkat lain", async () => {
    const { a, b } = await twoDevices();
    const project = await a.projects.create({ name: "Rumah", status: "active" });
    const note = await a.notes.create({ title: "Catatan", projectId: project.id });
    await syncAll(a, b);
    await a.projects.delete(project.id);
    await b.notes.delete(note.id);
    await syncAll(a, b);
    expect(await titlesOf(a)).toEqual([]);
    expect(await titlesOf(b)).toEqual([]);
  });

  it("melepas rujukan ke yang dihapus di perangkat lain", async () => {
    const { a, b } = await twoDevices();
    const project = await a.projects.create({ name: "Rumah", status: "active" });
    await syncAll(a, b);
    await a.projects.delete(project.id);
    const task = await b.tasks.create({ title: "Baru", projectId: project.id });
    const note = await b.notes.create({ title: "Baru", projectId: project.id });
    await syncAll(b, a);
    for (const { tasks, notes, projects } of [a, b]) {
      expect(await projects.list()).toEqual([]);
      expect((await tasks.get(task.id))?.projectId).toBeUndefined();
      expect((await notes.get(note.id))?.projectId).toBeUndefined();
    }
  });

  it("menggabungkan pemindahan halaman dengan tulisan di dalamnya", async () => {
    const { a, b } = await twoDevices();
    const house = await a.notes.create({ title: "Rumah" });
    const kitchen = await a.notes.create({ title: "Dapur", content: paragraphs("Cat") });
    await syncAll(a, b);
    await a.notes.move(kitchen.id, { parentId: house.id });
    await b.notes.save({
      ...must(await b.notes.get(kitchen.id)),
      content: paragraphs("Cat", "Keramik"),
    });
    await syncAll(b, a);
    for (const { notes, copies } of [a, b]) {
      const page = must(await notes.get(kitchen.id));
      expect(page.parentId).toBe(house.id);
      expect(plainTextOf(page.content)).toBe("Cat Keramik");
      expect(copies).toEqual([]);
    }
  });

  it("menampilkan halaman yang saling dimasukkan di susunan yang sama", async () => {
    const { a, b } = await twoDevices();
    const first = await a.notes.create({ title: "Satu" });
    const second = await a.notes.create({ title: "Dua" });
    await syncAll(a, b);
    await a.notes.move(first.id, { parentId: second.id });
    await b.notes.move(second.id, { parentId: first.id });
    await syncAll(a, b);
    const outlines = await Promise.all(
      [a, b].map(async ({ notes }) => {
        const tree = new PageTree(await notes.list());
        return tree.roots.map(({ id }) => [
          id,
          ...tree.descendantsOf(id).map((p) => p.id),
        ]);
      }),
    );
    expect(outlines[0]).toEqual(outlines[1]);
    expect(outlines[0]?.flat()).toHaveLength(2);
  });

  it("menyimpan halaman baru di dalam halaman yang dihapus di perangkat lain", async () => {
    const { a, b } = await twoDevices();
    const parent = await a.notes.create({ title: "Induk" });
    const child = await a.notes.create({ title: "Lama", parentId: parent.id });
    await syncAll(a, b);
    await a.notes.delete(parent.id);
    const added = await b.notes.create({ title: "Baru", parentId: parent.id });
    await syncAll(b, a);
    for (const device of [a, b]) {
      expect(await titlesOf(device)).toEqual(["Baru"]);
      expect((await device.notes.get(added.id))?.parentId).toBeUndefined();
      expect(await device.notes.get(child.id)).toBeUndefined();
    }
  });

  it("menggabungkan kolom database, dan menghapus isinya bersama database-nya", async () => {
    const { a, b } = await twoDevices();
    const { id } = await a.databases.databases.create("Buku");
    await a.databases.schema.add(id, { name: "Penulis", type: "text", options: [] });
    await syncAll(a, b);
    await a.databases.schema.add(id, { name: "Tahun", type: "number", options: [] });
    await b.databases.schema.add(id, { name: "Selesai", type: "checkbox", options: [] });
    const recordId = await b.databases.records.create(id);
    await syncAll(a, b);
    const names = must(await a.databases.databases.get(id)).properties.map(
      ({ name }) => name,
    );
    expect(names).toEqual(expect.arrayContaining(["Penulis", "Tahun", "Selesai"]));
    const view = await a.databases.views.getTable(id);
    expect(view.visibleProperties).toHaveLength(names.length);
    expect(await a.databases.databases.get(id)).toMatchObject({
      properties: must(await b.databases.databases.get(id)).properties,
    });

    // Satu mengubah database, yang lain menghapusnya: semuanya kembali utuh.
    await b.databases.databases.delete(id);
    await a.databases.databases.rename(id, "Buku bagus");
    await syncAll(b, a);
    for (const device of [a, b]) {
      expect(await device.databases.databases.get(id)).toMatchObject({
        name: "Buku bagus",
      });
      expect(
        (
          await device.databases.records.list(
            must(await device.databases.databases.get(id)),
          )
        ).map((row) => row.id),
      ).toEqual([recordId]);
    }

    // Hanya isinya yang diubah: database-nya tetap terhapus tanpa sisa.
    await b.databases.databases.delete(id);
    await a.databases.records.create(id);
    await syncAll(b, a);
    for (const { db } of [a, b]) {
      expect(await db.count("databases")).toBe(0);
      expect(await db.count("databaseRecords")).toBe(0);
      expect(await db.count("databaseViews")).toBe(0);
    }
  });
});

describe("gangguan", () => {
  it("tidak menggandakan apa pun bila jawaban server hilang", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({ title: "Satu", content: paragraphs("a") });
    await a.sync.syncNow();
    await a.notes.save({
      ...must(await a.notes.get(note.id)),
      content: paragraphs("a", "b"),
    });
    a.network.losesReplies = true;
    await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
    a.network.losesReplies = false;
    await a.notes.save({
      ...must(await a.notes.get(note.id)),
      content: paragraphs("a", "b", "c"),
    });
    await syncAll(a, b);
    expect(await b.notes.list()).toMatchObject([{ content: paragraphs("a", "b", "c") }]);
    expect(a.copies).toEqual([]);
  });

  it("mengirim ulang setelah pengiriman yang jawabannya hilang", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({ title: "Satu", content: paragraphs("a") });
    await syncAll(a, b);
    await a.notes.save({
      ...must(await a.notes.get(note.id)),
      content: paragraphs("a2"),
    });
    const { fetch } = a.network;
    const lossy = a.network as { fetch: typeof fetch };
    let isLost = false;
    lossy.fetch = fetch;
    a.network.requests.length = 0;
    const original = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const response = await original(...args);
      if (!isLost && args[1]?.method === "POST") {
        isLost = true;
        throw new TypeError("Sambungan putus");
      }
      return response;
    };
    try {
      await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
    } finally {
      globalThis.fetch = original;
    }
    expect(isLost).toBe(true);
    await a.notes.save({
      ...must(await a.notes.get(note.id)),
      content: paragraphs("a3"),
    });
    await syncAll(a, b);
    expect(await b.notes.list()).toMatchObject([{ content: paragraphs("a3") }]);
    expect([...a.copies, ...b.copies]).toEqual([]);
  });

  it("menghapus catatan baru yang sampai di server tanpa jawaban", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({ title: "Salah tulis" });
    a.network.losesReplies = true;
    await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
    a.network.losesReplies = false;
    await a.notes.delete(note.id);
    await syncAll(a, b);
    expect([await titlesOf(a), await titlesOf(b)]).toEqual([[], []]);
  });

  it("menghapus catatan yang dihidupkan lagi tanpa jawaban", async () => {
    const { a, b } = await twoDevices();
    const note = await a.notes.create({ title: "Bolak-balik" });
    await syncAll(a, b);
    await b.notes.delete(note.id);
    await b.sync.syncNow();
    // Suntingan ini mengalahkan penghapusannya, jadi catatannya dikirim lagi.
    await a.notes.update(note.id, { pinned: true });
    a.network.losesReplies = true;
    await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
    a.network.losesReplies = false;
    await a.notes.delete(note.id);
    await syncAll(a, b);
    expect([await titlesOf(a), await titlesOf(b)]).toEqual([[], []]);
  });

  it("meminta masuk lagi tanpa membuang apa pun, lalu melanjutkan", async () => {
    const { a, b } = await twoDevices();
    a.network.forgetSession();
    await a.notes.create({ title: "Tertahan" });
    await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "signed-out" });
    expect(a.sync.status).toMatchObject({ phase: "signed-out", pending: 1 });
    await expect(a.sync.signIn("salah")).rejects.toMatchObject({
      problem: "wrong-password",
    });
    await a.sync.signIn("kata sandi uji");
    await syncAll(a, b);
    expect(await titlesOf(b)).toEqual(["Tertahan"]);
  });

  it("menggabungkan data yang sudah ada saat perangkat baru bergabung", async () => {
    const server = await startServer();
    const a = await openDevice(server);
    await a.notes.create({ title: "Dari a" });
    await a.sync.syncNow();
    const b = await openDevice(server, { join: false });
    await b.notes.create({ title: "Sudah ada di b" });
    expect(b.sync.hasJoined).toBe(false);
    await b.sync.signIn("kata sandi uji");
    await b.sync.join(() => undefined);
    await syncAll(a, b);
    for (const device of [a, b]) {
      expect(await titlesOf(device)).toEqual(["Dari a", "Sudah ada di b"]);
    }
  });

  it("mengisi ulang database yang dikosongkan, bukan menghapus isi server", async () => {
    const { a, b } = await twoDevices();
    await a.notes.create({ title: "Berharga" });
    await syncAll(a, b);
    const { db } = a;
    const tx = db.transaction(["pages", "metadata", "workspaces"], "readwrite");
    await Promise.all([
      tx.objectStore("pages").clear(),
      tx.objectStore("metadata").clear(),
      tx.done,
    ]);
    await syncAll(a, b);
    expect(await titlesOf(a)).toEqual(["Berharga"]);
    expect(await titlesOf(b)).toEqual(["Berharga"]);
  });

  it("bergabung lagi bila data server dimulai dari awal", async () => {
    const first = await startServer();
    const network = createNetwork();
    const a = await openDevice(first, { network });
    await a.notes.create({ title: "Selamat" });
    await a.sync.syncNow();
    await first.close();
    const second = await startServer({ port: first.port });
    network.forgetSession();
    await a.sync.signIn("kata sandi uji");
    await a.sync.syncNow();
    expect(await titlesOf(await openDevice(second))).toEqual(["Selamat"]);
  });

  it("menyebarkan backup yang dipulihkan ke semua perangkat", async () => {
    const { a, b } = await twoDevices();
    const kept = await a.notes.create({ title: "Lama", content: paragraphs("asli") });
    await syncAll(a, b);
    const storage = new IdbBackupStorage(a.sync.db);
    const { file } = await storage.create(
      { appVersion: "1.0.0", createdAt: Date.now() },
      () => undefined,
    );
    await b.notes.save({
      ...must(await b.notes.get(kept.id)),
      content: paragraphs("diubah"),
    });
    await b.notes.create({ title: "Setelah backup" });
    await syncAll(b, a);
    expect(await a.notes.list()).toHaveLength(2);

    const backup = await storage.open(file, () => undefined);
    await storage.restore(backup, {}, () => undefined);
    await syncAll(a, b);
    for (const { notes } of [a, b]) {
      expect(await notes.list()).toMatchObject([
        { title: "Lama", content: paragraphs("asli") },
      ]);
    }
  });
});

describe("lampiran", () => {
  const file = (text: string, name = "catatan.txt") =>
    new File([text], name, { type: "text/plain" });

  it("sampai di perangkat lain beserta isinya, dan ikut terhapus", async () => {
    const { a, b, server } = await twoDevices();
    const note = await a.notes.create({ title: "Berlampiran" });
    const { id } = await a.attachments.add(file("isi lampiran"), { pageId: note.id });
    await syncAll(a, b);
    expect(await server.files.list()).toEqual([id]);
    expect(await b.attachments.get(id)).toMatchObject({
      name: "catatan.txt",
      pageId: note.id,
    });
    b.network.isOnline = false;
    const blob = must(await b.attachments.getBlob(id));
    expect(await blob.text()).toBe("isi lampiran");
    expect(blob.type).toBe("text/plain");
    b.network.isOnline = true;

    const tx = a.sync.db.transaction(["attachments", "attachmentBlobs"], "readwrite");
    await tx.objectStore("attachments").delete(id);
    await tx.objectStore("attachmentBlobs").delete(id);
    await tx.done;
    await syncAll(a, b);
    expect(await b.db.count("attachments")).toBe(0);
    expect(await b.db.count("attachmentBlobs")).toBe(0);
  });

  it("diunduh saat dibuka bila belum sempat diunduh", async () => {
    const { a, b } = await twoDevices();
    const { id } = await a.attachments.add(file("isi"), {});
    await a.sync.syncNow();
    await b.db.delete("attachmentBlobs", id);
    await b.sync.syncNow();
    await b.db.delete("attachmentBlobs", id);
    expect(await (await b.attachments.getBlob(id))?.text()).toBe("isi");
    expect(await b.db.count("attachmentBlobs")).toBe(1);
  });

  it("tidak menahan tulisan lain selama belum terunggah", async () => {
    const { a, b } = await twoDevices();
    await a.attachments.add(file("isi"), {});
    await a.notes.create({ title: "Tetap terkirim" });
    const original = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      init?.method === "PUT"
        ? Promise.reject(new TypeError("putus"))
        : original(url, init);
    try {
      await expect(a.sync.syncNow()).rejects.toMatchObject({ problem: "offline" });
      await b.sync.syncNow();
      expect(await titlesOf(b)).toEqual(["Tetap terkirim"]);
      expect(await b.db.count("attachments")).toBe(0);
      expect(a.sync.status.pending).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
    await syncAll(a, b);
    expect(await b.db.count("attachmentBlobs")).toBe(1);
  });
});

describe("acak", () => {
  it.each(Array.from({ length: 10 }, (_, index) => index + 1))(
    "tiga perangkat dengan sambungan buruk berakhir sama tanpa kehilangan tulisan (benih %i)",
    async (seed) => {
      let state = seed;
      const next = (max: number) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 8) % max;
      };
      const pick = <T extends { id: string }>(rows: T[]): T | undefined =>
        rows.sort((a, b) => (a.id < b.id ? -1 : 1))[next(Math.max(rows.length, 1))];
      /** Data yang berubah di tengah tindakan ini memang harus ditolak. */
      const attempt = async (work: Promise<unknown>): Promise<boolean> => {
        try {
          await work;
          return true;
        } catch (error) {
          if (
            error instanceof StaleWriteError ||
            error instanceof NotFoundError ||
            // Dipindahkan ke dalam halaman yang ada di dalamnya.
            error instanceof InputError
          ) {
            return false;
          }
          throw error;
        }
      };
      const server = await startServer();
      const devices = [
        await openDevice(server),
        await openDevice(server),
        await openDevice(server),
      ];
      const written = new Set<string>();
      const deleted = new Set<string>();
      const running: Promise<unknown>[] = [];

      for (let step = 0; step < 100; step += 1) {
        const device = devices[next(3)] ?? must(devices[0]);
        const { notes, tasks, network, sync } = device;
        const note = pick(await notes.list());
        const task = pick(await tasks.list());
        const kind = next(18);
        if (!note || kind === 0) {
          written.add(`n${step}.`);
          await notes.create({ title: `n${step}`, content: paragraphs(`n${step}.`) });
        } else if (kind <= 5) {
          const blocks = [...(note.content.content ?? [])];
          const text = `t${step}.`;
          const index = next(blocks.length + 1);
          const isAppended = next(2) === 0 && index < blocks.length;
          const previous = isAppended ? plainTextOf(must(blocks[index])) : "";
          blocks.splice(
            index,
            isAppended ? 1 : 0,
            ...(paragraphs(previous + text).content ?? []),
          );
          const content = { type: "doc", content: blocks };
          if (await attempt(notes.save({ ...note, content }))) written.add(text);
        } else if (kind === 6) {
          await attempt(notes.update(note.id, { pinned: !note.pinned }));
        } else if (kind === 7) {
          await Promise.all(running);
          const pages = await notes.list();
          // Bukan isi `note`, yang bisa sudah berubah selama sinkronisasi di atas.
          const removed = pages.filter(({ id }) => id === note.id);
          removed.push(...new PageTree(pages).descendantsOf(note.id));
          for (const { content } of removed) {
            for (const text of plainTextOf(content).match(/[nt]\d+\./g) ?? []) {
              deleted.add(text);
            }
          }
          await attempt(notes.delete(note.id));
        } else if (kind === 8) {
          await attempt(tasks.create({ title: `tugas ${step}`, pageId: note.id }));
        } else if (kind <= 10 && task) {
          const changes = kind === 9 ? { title: `${task.title}+` } : { status: "done" };
          await attempt(tasks.update(task.id, changes as Partial<typeof task>));
        } else if (kind === 11 && task) {
          await attempt(tasks.delete(task.id));
        } else if (kind >= 16) {
          const parentId = pick(await notes.list())?.id;
          await attempt(notes.move(note.id, { parentId }));
        } else {
          network.isOnline = next(5) > 0;
          network.losesReplies = next(5) === 0;
          // Sebagian berjalan selagi perangkat yang sama terus dipakai.
          const syncing = sync.syncNow().catch(() => undefined);
          running.push(syncing);
          if (next(2) === 0) await syncing;
        }
      }
      await Promise.all(running);
      for (const { network } of devices) {
        network.isOnline = true;
        network.losesReplies = false;
      }
      await syncAll(...devices, ...devices);

      const [first = {}, ...others] = await Promise.all(devices.map(contentsOf));
      for (const other of others) expect(other).toEqual(first);
      const everything = JSON.stringify(first);
      const isLost = (text: string) => !everything.includes(text) && !deleted.has(text);
      expect([...written].filter(isLost)).toEqual([]);
      const pages = new Set(first.pages?.map((page) => (page as { id: string }).id));
      const links = (first.tasks as { pageId?: string }[]).flatMap(
        ({ pageId }) => pageId ?? [],
      );
      const parents = (first.pages as { parentId?: string }[]).flatMap(
        ({ parentId }) => parentId ?? [],
      );
      expect([...links, ...parents].filter((id) => !pages.has(id))).toEqual([]);
      for (const { errors } of devices) expect(errors).toEqual([]);
    },
  );
});
