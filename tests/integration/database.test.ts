import { describe, expect, it, vi } from "vitest";
import { PersistenceError, SchemaVersionError } from "@/core/errors";
import { STORE_NAMES } from "@/core/types";
import { openDatabase } from "@/infrastructure/database/db";
import { MIGRATIONS } from "@/infrastructure/database/migrations";
import type { Migration } from "@/infrastructure/database/migrations/migration";
import { openTestDatabase } from "./support";

/** Salinan tabel index di docs/DATABASE_SCHEMA.md §3. */
const EXPECTED_INDEXES: Record<string, Record<string, string | string[]>> = {
  pages: {
    byWorkspace: "workspaceId",
    byProject: "projectId",
    byUpdatedAt: "updatedAt",
    byTag: "tags",
  },
  tasks: {
    byWorkspace: "workspaceId",
    byProject: "projectId",
    byPage: "pageId",
    byParent: "parentTaskId",
    byDueDate: "dueDate",
    byStatus: "status",
  },
  projects: { byWorkspace: "workspaceId", byStatus: "status" },
  databases: { byWorkspace: "workspaceId" },
  databaseRecords: {
    byDatabase: "databaseId",
    byDatabasePosition: ["databaseId", "position"],
  },
  databaseViews: { byDatabase: "databaseId" },
  attachments: { byPage: "pageId", byProject: "projectId" },
  revisions: { byPageCreatedAt: ["pageId", "createdAt"] },
};

const uniqueName = () => `test-${crypto.randomUUID()}`;

describe("openDatabase", () => {
  it("membuat versi 1 dengan seluruh store dan index", async () => {
    const db = await openTestDatabase({ migrations: MIGRATIONS.slice(0, 1) });

    expect(db.version).toBe(1);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    const tx = db.transaction(STORE_NAMES);
    for (const name of STORE_NAMES) {
      const store = tx.objectStore(name);
      const isKeyValue = name === "settings" || name === "metadata";
      expect(store.keyPath, name).toBe(isKeyValue ? "key" : "id");

      const indexNames = [...store.indexNames] as string[];
      const indexes = Object.fromEntries(
        indexNames.map((index) => [index, store.index(index as never).keyPath]),
      );
      expect(indexes, name).toEqual(EXPECTED_INDEXES[name] ?? {});
    }
    expect(tx.objectStore("pages").index("byTag").multiEntry).toBe(true);
  });

  it("menjalankan hanya migrasi yang belum diterapkan, berurutan", async () => {
    const name = uniqueName();
    const calls: string[] = [];
    const step =
      (label: string): Migration =>
      async (db, tx) => {
        calls.push(label);
        if (label === "v1") db.createObjectStore("notes", { keyPath: "id" });
        await tx.objectStore("notes").put({ id: label });
      };

    (await openDatabase({ name, migrations: [step("v1")] })).close();
    calls.length = 0;
    const db = await openTestDatabase({
      name,
      migrations: [step("v1"), step("v2"), step("v3")],
    });

    expect(calls).toEqual(["v2", "v3"]);
    expect(db.version).toBe(3);
    expect(await db.getAllKeys("notes" as never)).toEqual(["v1", "v2", "v3"]);
  });

  it("membatalkan seluruh upgrade bila satu migrasi gagal di tengah", async () => {
    const name = uniqueName();
    const first: Migration = async (db) => {
      await db.createObjectStore("notes", { keyPath: "id" }).put({ id: "asli" });
    };
    const failing: Migration = async (db, tx) => {
      db.createObjectStore("baru");
      await tx.objectStore("notes").put({ id: "asli", rusak: true });
      throw new Error("migrasi gagal");
    };
    (await openDatabase({ name, migrations: [first] })).close();

    const attempt = openDatabase({ name, migrations: [first, failing] });
    await expect(attempt).rejects.toBeInstanceOf(PersistenceError);
    await expect(attempt).rejects.toMatchObject({ cause: { message: "migrasi gagal" } });

    const db = await openTestDatabase({ name, migrations: [first] });
    expect(db.version).toBe(1);
    expect([...db.objectStoreNames]).toEqual(["notes"]);
    expect(await db.getAll("notes" as never)).toEqual([{ id: "asli" }]);
  });

  it("menolak database dari versi aplikasi yang lebih baru", async () => {
    const name = uniqueName();
    const noop: Migration = () => undefined;
    (await openDatabase({ name, migrations: [...MIGRATIONS, noop] })).close();

    await expect(openDatabase({ name })).rejects.toBeInstanceOf(SchemaVersionError);
  });

  it("melepas koneksi lama saat tab lain membawa versi baru", async () => {
    const name = uniqueName();
    const onConnectionLost = vi.fn();
    const noop: Migration = () => undefined;
    await openTestDatabase({ name, onConnectionLost });

    const upgraded = await openTestDatabase({ name, migrations: [...MIGRATIONS, noop] });

    expect(upgraded.version).toBe(MIGRATIONS.length + 1);
    expect(onConnectionLost).toHaveBeenCalledOnce();
  });
});
