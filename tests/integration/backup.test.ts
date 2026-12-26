import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportError, QuotaError } from "@/core/errors";
import { crc32 } from "@/infrastructure/backup/crc32";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import { openBackup } from "@/infrastructure/backup/open-backup";
import type { Database } from "@/infrastructure/database/db";
import { MIGRATIONS } from "@/infrastructure/database/migrations";
import type { Migration } from "@/infrastructure/database/migrations/migration";
import type { BackupManifest } from "@/modules/backup/model/backup-format";
import {
  bytesOf,
  dump,
  id,
  NESTED_ZIP,
  PHOTO,
  seedEverything,
  tamper,
} from "./backup-support";
import { openTestDatabase } from "./support";

const INFO = { appVersion: "0.1.0", createdAt: Date.UTC(2026, 11, 24, 8) };
const ignoreProgress = () => undefined;

let db: Database;
let storage: IdbBackupStorage;

beforeEach(async () => {
  db = await openTestDatabase();
  storage = new IdbBackupStorage(db);
  await seedEverything(db);
});

const createFile = async () => (await storage.create(INFO, ignoreProgress)).file;
const open = (file: Blob) => storage.open(file, ignoreProgress);
const reasonOf = async (file: Blob): Promise<string> => {
  const error: unknown = await open(file).then(
    () => new Error("Backup diterima"),
    (reason: unknown) => reason,
  );
  if (!(error instanceof ImportError)) throw error;
  return error.reason;
};

it("menghitung CRC-32 seperti standar ZIP, juga per potongan", () => {
  const bytes = new TextEncoder().encode("123456789");
  expect(crc32(bytes)).toBe(0xcbf43926);
  expect(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4)))).toBe(0xcbf43926);
});

describe("membuat lalu memulihkan", () => {
  it("menghasilkan data yang identik di database kosong", async () => {
    const created = await storage.create(INFO, ignoreProgress);
    const target = await openTestDatabase();

    const backup = await open(created.file);
    await new IdbBackupStorage(target).restore(
      backup,
      { lastBackupAt: 7 },
      ignoreProgress,
    );

    expect(await dump(target)).toEqual(await dump(db));
    expect(await target.getAll("metadata")).toEqual([
      expect.objectContaining({ key: "lastBackupAt", value: 7 }),
    ]);
    expect(created).toMatchObject({ invalidRecords: 0, unreadableFiles: 0 });
  });

  it("mencatat jumlah record, versi, dan lampiran di manifest", async () => {
    const { manifest } = await storage.create(INFO, ignoreProgress);

    expect(manifest).toEqual({
      ...INFO,
      backupFormatVersion: 1,
      schemaVersion: MIGRATIONS.length,
      counts: {
        workspaces: 1,
        pages: 2,
        tasks: 2,
        projects: 1,
        databases: 1,
        databaseRecords: 2,
        databaseViews: 1,
        attachments: 2,
        revisions: 1,
        settings: 1,
      },
      attachments: [
        { id: id(7), size: PHOTO.length },
        { id: id(8), size: NESTED_ZIP.length },
      ],
    });
  });

  it("menggantikan isi yang ada, termasuk lampiran ber-ID sama yang isinya berbeda", async () => {
    const file = await createFile();
    const expected = await dump(db);
    await db.put("attachmentBlobs", { id: id(7), blob: new Blob(["rusak"]) });
    await db.put("attachmentBlobs", { id: id(99), blob: new Blob(["lama"]) });
    await db.delete("tasks", id(4));
    await db.put("settings", { key: "sidebarCollapsed", value: true, updatedAt: 1 });

    await storage.restore(await open(file), {}, ignoreProgress);

    expect(await dump(db)).toEqual(expected);
  });

  it("melewati record dan lampiran yang rusak, dan menyebutkan jumlahnya", async () => {
    await db.put("tasks", { id: id(50), title: "" } as never);
    await db.delete("attachmentBlobs", id(7));

    const created = await storage.create(INFO, ignoreProgress);

    expect(created).toMatchObject({ invalidRecords: 1, unreadableFiles: 1 });
    expect((await open(created.file)).rows.attachments).toHaveLength(2);
  });

  it("melaporkan kemajuan dari besar lampiran", async () => {
    const progress: (number | undefined)[] = [];
    await storage.create(INFO, (value) => progress.push(value));
    expect(progress[0]).toBeUndefined();
    expect(progress.at(-1)).toBe(1);
  });
});

describe("menolak sebelum database disentuh", () => {
  it("menerima backup yang disusun ulang tanpa perubahan isi", async () => {
    const backup = await open(await tamper(await createFile(), {}));
    expect(backup.manifest.counts.pages).toBe(2);
    const { blob } = await backup.readAttachment(id(7));
    expect(await bytesOf(blob)).toEqual(PHOTO);
  });

  it.each<[string, (file: Blob) => Promise<Blob> | Blob, string]>([
    ["file kosong", () => new Blob([]), "not-a-backup"],
    ["file lain", () => new Blob(["bukan zip ".repeat(500)]), "not-a-backup"],
    ["ZIP lain", () => new Blob([NESTED_ZIP]), "not-a-backup"],
    [
      "manifest berbentuk lain",
      (file) => tamper(file, { "manifest.json": () => ({ name: "aplikasi lain" }) }),
      "not-a-backup",
    ],
    [
      "format yang lebih baru",
      (file) =>
        tamper(file, {
          "manifest.json": (m: object) => ({
            backupFormatVersion: 2,
            schemaVersion: 1,
            m,
          }),
        }),
      "newer-version",
    ],
    [
      "skema yang lebih baru",
      (file) =>
        tamper(file, {
          "manifest.json": (m: object) => ({
            ...m,
            schemaVersion: MIGRATIONS.length + 1,
          }),
        }),
      "newer-version",
    ],
    [
      "jumlah yang tidak cocok",
      (file) => tamper(file, { "data/tasks.json": (rows: unknown[]) => rows.slice(1) }),
      "damaged",
    ],
    [
      "file data yang hilang",
      (file) => tamper(file, { "data/pages.json": undefined }),
      "damaged",
    ],
    [
      "record yang tidak valid",
      (file) =>
        tamper(file, {
          "data/tasks.json": ([first, second]: object[]) => [
            first,
            { ...second, status: "selesai" },
          ],
        }),
      "damaged",
    ],
    [
      "ID ganda",
      (file) =>
        tamper(file, { "data/tasks.json": ([first]: object[]) => [first, first] }),
      "damaged",
    ],
    [
      "tanpa workspace",
      (file) =>
        tamper(file, {
          "data/workspaces.json": () => [],
          "manifest.json": (m: BackupManifest) => ({
            ...m,
            counts: { ...m.counts, workspaces: 0 },
          }),
        }),
      "damaged",
    ],
    [
      "lampiran yang hilang",
      (file) => tamper(file, { [`attachments/${id(7)}`]: undefined }),
      "damaged",
    ],
    [
      "lampiran yang tidak terdaftar",
      (file) => tamper(file, { [`attachments/${id(70)}`]: new Uint8Array([1]) }),
      "damaged",
    ],
    [
      "jenis lampiran yang dapat membawa skrip",
      (file) =>
        tamper(file, {
          "data/attachments.json": ([first, second]: object[]) => [
            { ...first, mimeType: "text/html" },
            second,
          ],
        }),
      "damaged",
    ],
    [
      "program yang menyamar sebagai teks",
      (file) =>
        tamper(file, {
          "data/attachments.json": ([first, second]: object[]) => [
            { ...first, name: "Faktur.exe", mimeType: "text/plain" },
            second,
          ],
        }),
      "damaged",
    ],
    [
      "nama lampiran yang memuat folder",
      (file) =>
        tamper(file, {
          "data/attachments.json": ([first, second]: object[]) => [
            { ...first, name: "../foto.png" },
            second,
          ],
        }),
      "damaged",
    ],
    [
      "waktu yang tidak dapat ditampilkan",
      (file) =>
        tamper(file, {
          "data/pages.json": ([first, second]: object[]) => [
            { ...first, updatedAt: 9e15 },
            second,
          ],
        }),
      "damaged",
    ],
    [
      "bukan JSON",
      (file) => tamper(file, { "data/pages.json": new Uint8Array([0x5b, 0xff, 0x5d]) }),
      "damaged",
    ],
  ])("menolak %s", async (_, change, reason) => {
    const before = await dump(db);

    expect(await reasonOf(await change(await createFile()))).toBe(reason);

    expect(await dump(db)).toEqual(before);
  });

  it("menolak isi yang mengembang melebihi ukuran yang dicatat", async () => {
    const huge = new TextEncoder().encode(`[${" ".repeat(5_000_000)}]`);
    const bytes = await bytesOf(
      await tamper(await createFile(), { "data/pages.json": huge }),
    );
    const view = new DataView(bytes.buffer);
    // Ukuran asli di daftar isi diganti menjadi 10 byte.
    for (let at = 0; at < bytes.length - 46; at += 1) {
      if (
        view.getUint32(at, true) === 0x02014b50 &&
        view.getUint32(at + 24, true) > 5e6
      ) {
        view.setUint32(at + 24, 10, true);
      }
    }
    expect(await reasonOf(new Blob([bytes]))).toBe("damaged");
  });

  it("menolak record yang jumlah ukurannya melebihi memori", async () => {
    const bytes = await bytesOf(await createFile());
    const view = new DataView(bytes.buffer);
    // Setiap file masih di bawah batas, tetapi jumlahnya tidak.
    for (let at = 0; at < bytes.length - 46; at += 1) {
      const isEntry = view.getUint32(at, true) === 0x02014b50;
      const name = new TextDecoder().decode(bytes.slice(at + 46, at + 51));
      if (isEntry && name === "data/") view.setUint32(at + 24, 30_000_000, true);
    }
    await expect(open(new Blob([bytes]))).rejects.toThrow("terlalu besar");
  });

  it("tidak pernah menerima isi yang berubah, di mana pun kerusakannya", async () => {
    const original = await bytesOf(await createFile());
    const expected = await open(new Blob([original]));
    const accepted: number[] = [];

    for (let at = 0; at < original.length; at += at < 1000 ? 7 : 1511) {
      const damaged = original.slice();
      damaged[at] = (damaged[at] ?? 0) ^ 0x41;
      const result = await open(new Blob([damaged])).catch((error: unknown) => {
        expect(error).toBeInstanceOf(ImportError);
      });
      if (!result) continue;
      accepted.push(at);
      expect(result.manifest).toEqual(expected.manifest);
      expect(result.rows).toEqual(expected.rows);
    }
    // Hanya byte yang tidak membawa isi, misalnya waktu file, yang boleh lolos.
    expect(accepted.length).toBeLessThan(80);
  }, 30_000);

  it("menolak file yang terpotong di mana pun", async () => {
    const original = await bytesOf(await createFile());
    for (const part of [0.1, 0.5, 0.9, 0.999]) {
      const cut = original.slice(0, Math.floor(original.length * part));
      expect(await reasonOf(new Blob([cut]))).toBe("damaged");
    }
  });
});

describe("restore yang gagal di tengah", () => {
  /** Backup dari workspace lain, sehingga semua ID lampirannya baru. */
  const otherBackup = async () => {
    const other = await openTestDatabase();
    await other.put("workspaces", {
      id: id(200),
      name: "Kantor",
      createdAt: 1,
      updatedAt: 1,
    });
    const mimeType = "text/plain";
    for (const n of [201, 202, 203]) {
      const blob = new Blob([`isi ${n}`], { type: mimeType });
      await other.put("attachmentBlobs", { id: id(n), blob });
      await other.put("attachments", {
        id: id(n),
        workspaceId: id(200),
        createdAt: 1,
        updatedAt: 1,
        rev: 1,
        name: `${n}.txt`,
        mimeType,
        size: blob.size,
      });
    }
    const { file } = await new IdbBackupStorage(other).create(INFO, ignoreProgress);
    return open(file);
  };

  /** Membuat `put` atau `add` ke `store` gagal mulai dari panggilan ke-`nth`. */
  const failOn = (store: string, nth: number, name = "UnknownError") => {
    let calls = 0;
    for (const method of ["put", "add"] as const) {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `apply`
      const original = IDBObjectStore.prototype[method];
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore["put"]>
      ) {
        if (this.name === store && ++calls >= nth) throw new DOMException("Uji", name);
        return original.apply(this, args);
      });
    }
  };

  const expectUntouched = async (work: () => Promise<unknown>) => {
    const before = await dump(db);
    const metadata = await db.getAll("metadata");
    const error: unknown = await work().then(
      () => new Error("Restore berhasil"),
      (reason: unknown) => reason,
    );
    vi.restoreAllMocks();
    expect(await dump(db)).toEqual(before);
    expect(await db.getAll("metadata")).toEqual(metadata);
    return error;
  };

  it.each([
    ["lampiran pertama", "attachmentBlobs", 1],
    ["lampiran terakhir", "attachmentBlobs", 3],
    ["record pertama", "workspaces", 1],
    ["record terakhir", "attachments", 3],
  ])("membiarkan data lama utuh bila gagal di %s", async (_, store, nth) => {
    const backup = await otherBackup();
    failOn(store, nth);
    await expectUntouched(() => storage.restore(backup, {}, ignoreProgress));
  });

  it("meneruskan penyebab storage penuh", async () => {
    const backup = await otherBackup();
    failOn("attachmentBlobs", 2, "QuotaExceededError");
    const error = await expectUntouched(() =>
      storage.restore(backup, {}, ignoreProgress),
    );
    expect(error).toBeInstanceOf(QuotaError);
  });

  it("membersihkan sisa lampiran bila aplikasi ditutup di tengah", async () => {
    const before = await dump(db);
    const backup = await otherBackup();
    // Tanpa akhir: seperti tab yang ditutup setelah dua lampiran ditulis.
    let written = 0;
    void storage.restore(
      {
        ...backup,
        readAttachment: (key) =>
          ++written > 2 ? new Promise(() => undefined) : backup.readAttachment(key),
      },
      {},
      ignoreProgress,
    );
    await vi.waitFor(async () => {
      expect(await db.count("attachmentBlobs")).toBe(4);
    });
    // `navigator.locks` di Node dipakai bersama satu proses, jadi kuncinya masih dipegang.
    vi.stubGlobal("navigator", {});

    await new IdbBackupStorage(db).discardInterruptedRestore();

    vi.unstubAllGlobals();
    expect(await dump(db)).toEqual(before);
    expect(await db.get("metadata", "restoreInProgress")).toBeUndefined();
  });

  it("tidak membuang lampiran tanpa metadata bila tidak ada restore yang terhenti", async () => {
    await db.put("attachmentBlobs", { id: id(60), blob: new Blob(["baru diunggah"]) });
    await storage.discardInterruptedRestore();
    expect(await db.getKey("attachmentBlobs", id(60))).toBe(id(60));
  });

  it("batal bila lampiran yang sudah ditulis dihapus sebelum data diganti", async () => {
    const backup = await otherBackup();
    await expectUntouched(() =>
      storage.restore(
        {
          ...backup,
          async readAttachment(key) {
            if (key === id(203)) await db.delete("attachmentBlobs", id(201));
            return backup.readAttachment(key);
          },
        },
        {},
        ignoreProgress,
      ),
    );
  });
});

describe("backup dari skema lama", () => {
  /** Migrasi yang mengubah isi, seperti yang mungkin datang di versi berikutnya. */
  const rename: Migration = async (_db, tx) => {
    let cursor = await tx.objectStore("pages").openCursor();
    while (cursor) {
      const page = cursor.value as { title: string };
      await cursor.update({ ...page, title: `${page.title} (baru)` });
      cursor = await cursor.continue();
    }
  };
  const migrations = [...MIGRATIONS, rename];
  const expectNoTemporaryDatabase = async () => {
    const names = (await indexedDB.databases()).map(({ name }) => name);
    expect(names).not.toContain("personal-workspace-migration");
  };

  it("dinaikkan dengan migrasi yang sama dengan database", async () => {
    const backup = await openBackup(await createFile(), ignoreProgress, migrations);

    expect(backup.rows.pages).toEqual([
      expect.objectContaining({ title: "Rencana <b>cat</b> (baru)" }),
      expect.objectContaining({ title: " (baru)" }),
    ]);
    expect(backup.rows.tasks).toEqual(await db.getAll("tasks"));
    await expectNoTemporaryDatabase();
  });

  it("ditolak bila migrasinya gagal, tanpa sisa database sementara", async () => {
    const broken: Migration = () => Promise.reject(new Error("uji"));
    await expect(
      openBackup(await createFile(), ignoreProgress, [...MIGRATIONS, broken]),
    ).rejects.toMatchObject({ reason: "damaged" });
    await expectNoTemporaryDatabase();
  });
});
