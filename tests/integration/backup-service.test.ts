import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { DAY_MS } from "@/core/utilities";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import type { Database } from "@/infrastructure/database/db";
import { IdbKeyValueRepository } from "@/infrastructure/database/repositories/key-value-repository";
import { BackupService } from "@/modules/backup";
import { dump, id, seedEverything } from "./backup-support";
import { openTestDatabase } from "./support";

const START = Date.UTC(2026, 11, 24);

let db: Database;
let now: number;
let events: DomainEvent[];
let savePending: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

beforeEach(async () => {
  db = await openTestDatabase();
  await seedEverything(db);
  now = START;
  events = [];
  savePending = vi.fn(() => Promise.resolve());
});

const createService = (target = db) => {
  const bus = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  bus.subscribeAll((event) => events.push(event));
  return new BackupService({
    storage: new IdbBackupStorage(target),
    metadata: new IdbKeyValueRepository(target, "metadata"),
    events: bus,
    appVersion: "1.2.3",
    workspaceCreatedAt: START,
    savePending: () => savePending(),
    clock: () => now,
  });
};
const ignoreProgress = () => undefined;

describe("BackupService", () => {
  it("menyimpan perubahan tertunda, lalu mencatat waktu backup terakhir", async () => {
    savePending.mockImplementation(async () => {
      const page = await db.get("pages", id(3));
      if (page) await db.put("pages", { ...page, title: "Baru diketik" });
    });
    const backup = createService();

    const { file, manifest } = await backup.create();

    expect(manifest).toMatchObject({ appVersion: "1.2.3", createdAt: START });
    const opened = await backup.open(file, ignoreProgress);
    expect(opened.rows.pages[0]).toMatchObject({ title: "Baru diketik" });
    expect(backup.state).toEqual({
      lastBackupAt: START,
      isCreating: false,
      progress: undefined,
    });
    const other = createService();
    await other.load();
    expect(other.state.lastBackupAt).toBe(START);
  });

  it("menggabungkan permintaan yang bersamaan menjadi satu backup", async () => {
    const backup = createService();
    const [first, second] = await Promise.all([backup.create(), backup.create()]);
    expect(second).toBe(first);
    expect(savePending).toHaveBeenCalledOnce();
  });

  it("dapat ditunggu selama prosesnya berjalan, juga bila gagal", async () => {
    const backup = createService();
    await backup.whenIdle();
    const creating = backup.create();
    await backup.whenIdle();
    expect(backup.state).toMatchObject({ lastBackupAt: START });
    await creating;

    savePending.mockRejectedValueOnce(new Error("uji"));
    const failing = backup.create().catch(() => "gagal");
    await backup.whenIdle();
    await expect(failing).resolves.toBe("gagal");
  });

  it("tidak mencatat backup yang gagal, dan dapat dicoba lagi", async () => {
    savePending.mockRejectedValueOnce(new Error("uji"));
    const backup = createService();

    await expect(backup.create()).rejects.toThrow("uji");

    expect(backup.state).toMatchObject({ lastBackupAt: undefined, isCreating: false });
    await expect(backup.create()).resolves.toBeDefined();
  });

  it("memberi tahu tab lain setelah memulihkan, dan memakai waktu backup-nya", async () => {
    const { file } = await createService().create();
    const target = await openTestDatabase();
    now = START + 40 * DAY_MS;
    const backup = createService(target);
    const opened = await backup.open(file, ignoreProgress);

    await backup.restore(opened, ignoreProgress);

    expect(events).toEqual([{ type: "workspace.restored" }]);
    expect(backup.isRestoring).toBe(false);
    await backup.load();
    expect(backup.state.lastBackupAt).toBe(START);
    expect(await dump(target)).toEqual(await dump(db));
  });
});

describe("pengingat", () => {
  it.each([
    ["belum waktunya", { days: 13.9, reminder: 14, persisted: true }, false],
    ["sudah waktunya", { days: 14, reminder: 14, persisted: true }, true],
    ["dimatikan", { days: 400, reminder: 0, persisted: false }, false],
    [
      "lebih sering tanpa izin permanen",
      { days: 7, reminder: 30, persisted: false },
      true,
    ],
    [
      "mengikuti pilihan dengan izin permanen",
      { days: 7, reminder: 30, persisted: true },
      false,
    ],
  ])("%s", async (_, { days, reminder, persisted }, expected) => {
    now = START + days * DAY_MS;
    expect(await createService().isReminderDue(reminder, persisted)).toBe(expected);
  });

  it("dihitung dari backup terakhir dan dapat ditunda sehari", async () => {
    const backup = createService();
    now = START + 10 * DAY_MS;
    await backup.create();
    now = START + 20 * DAY_MS;
    expect(await backup.isReminderDue(14, true)).toBe(false);
    now = START + 24 * DAY_MS;
    expect(await backup.isReminderDue(14, true)).toBe(true);

    await backup.snoozeReminder();

    expect(await backup.isReminderDue(14, true)).toBe(false);
    now += DAY_MS;
    expect(await backup.isReminderDue(14, true)).toBe(true);
  });

  it("tidak muncul selama belum ada data", async () => {
    const empty = await openTestDatabase();
    now = START + 100 * DAY_MS;
    expect(await createService(empty).isReminderDue(14, false)).toBe(false);
  });
});

describe("pemeriksaan keutuhan", () => {
  const check = async () => {
    const { issues, repairable } = await createService().checkIntegrity();
    return { issues: Object.fromEntries(issues), repairable };
  };

  it("tidak menemukan masalah pada data yang utuh", async () => {
    expect(await check()).toEqual({ issues: {}, repairable: [] });
  });

  it("menemukan setiap jenis masalah", async () => {
    const page = await db.get("pages", id(3));
    if (!page) throw new Error("Contoh tidak lengkap");
    const task = { ...(await db.get("tasks", id(9))), title: "Cucu" };
    await db.put("tasks", { ...task, id: id(30), parentTaskId: id(9) } as never);
    await db.put("tasks", { ...task, id: id(31), parentTaskId: id(404) } as never);
    await db.put("tasks", { id: id(32) } as never);
    await db.delete("attachments", id(7));
    await db.delete("attachmentBlobs", id(8));
    const record = await db.get("databaseRecords", id(10));
    const values = { [id(6)]: "bukan angka", [id(405)]: 1 };
    await db.put("databaseRecords", { ...record, values } as never);
    await db.put("databaseRecords", {
      ...record,
      id: id(33),
      databaseId: id(406),
    } as never);

    expect(await check()).toEqual({
      issues: {
        "broken-link": 1,
        "nested-subtask": 1,
        orphan: 1,
        "missing-file": 2,
        "unowned-file": 1,
        "invalid-value": 2,
        "invalid-record": 1,
      },
      repairable: [
        { store: "tasks", field: "parentTaskId", target: id(404) },
        { store: "tasks", field: "parentTaskId", target: id(9) },
      ],
    });
  });

  it("melepas link rusak saja, dan memberi tahu tampilan yang terbuka", async () => {
    await db.delete("projects", id(2));
    const backup = createService();
    const [parent, subtask] = await db.getAll("tasks");
    if (!parent) throw new Error("Contoh tidak lengkap");

    const report = await backup.repair(await backup.checkIntegrity());

    expect(report.issues.size).toBe(0);
    const { projectId, ...detached } = parent;
    expect(projectId).toBe(id(2));
    expect(await db.getAll("tasks")).toEqual([
      { ...detached, rev: parent.rev + 1 },
      subtask,
    ]);
    expect(events).toEqual([
      { type: "page.saved", id: id(3) },
      { type: "task.saved", id: id(4) },
    ]);
  });
});
