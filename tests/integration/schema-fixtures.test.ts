import { readdir, readFile } from "node:fs/promises";
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { BACKUP_STORES } from "@/modules/backup/model/backup-format";
import { checkIntegrity } from "@/modules/backup/services/integrity";
import {
  AttachmentFile,
  AttachmentImage,
  baseExtensions,
  PageLink,
} from "@/modules/notes/services/document-schema";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import type { Database } from "@/infrastructure/database/db";
import { MIGRATIONS } from "@/infrastructure/database/migrations";
import { openTestDatabase } from "./support";

const FIXTURES = "tests/fixtures";
const VERSIONS = MIGRATIONS.map((_, index) => index + 1);
const ignoreProgress = () => undefined;

type RawRows = Record<string, Record<string, unknown>[]>;

const readFixture = async (version: number): Promise<RawRows> =>
  JSON.parse(await readFile(`${FIXTURES}/database-v${version}.json`, "utf8")) as RawRows;

/** Membentuk database seperti yang ditinggalkan aplikasi pada versi skema itu. */
async function createDatabase(name: string, version: number): Promise<void> {
  const old = await openTestDatabase({ name, migrations: MIGRATIONS.slice(0, version) });
  const { attachmentBlobs = [], ...rows } = await readFixture(version);
  for (const [store, items] of Object.entries(rows)) {
    for (const row of items) await old.put(store as never, row as never);
  }
  for (const { id, type, base64 } of attachmentBlobs as Record<string, string>[]) {
    const blob = new Blob([Buffer.from(base64 ?? "", "base64")], { type: type ?? "" });
    await old.put("attachmentBlobs", { id: id ?? "", blob });
  }
  old.close();
}

/** Semua record terbaca, semua relasi utuh, dan isi catatan dapat dibuka editor. */
async function expectUsable(db: Database, counts: Record<string, number>): Promise<void> {
  const contents = await new IdbBackupStorage(db).readAll();
  expect(contents.invalidRecords).toBe(0);
  expect(checkIntegrity(contents)).toEqual({
    issues: new Map(),
    repairable: [],
  });
  for (const store of BACKUP_STORES) {
    expect(contents.rows[store], store).toHaveLength(counts[store] ?? 0);
  }
  const schema = getSchema([
    ...baseExtensions(),
    AttachmentImage,
    AttachmentFile,
    PageLink,
  ]);
  for (const { content } of contents.rows.pages) schema.nodeFromJSON(content).check();
}

const countsOf = (rows: RawRows): Record<string, number> =>
  Object.fromEntries(Object.entries(rows).map(([store, items]) => [store, items.length]));

/**
 * Fixture dibuat aplikasi saat versi skemanya masih terkini, lalu tidak pernah diubah. Saat
 * menambah migrasi, buat fixture untuk versi barunya juga.
 */
describe("data dari versi skema sebelumnya", () => {
  it("memiliki fixture untuk setiap versi", async () => {
    expect((await readdir(FIXTURES)).sort()).toEqual(
      VERSIONS.flatMap((version) => [
        `backup-v${version}.zip`,
        `database-v${version}.json`,
      ]).sort(),
    );
  });

  it.each(VERSIONS)("database versi %i tetap terbaca seluruhnya", async (version) => {
    const name = `test-${crypto.randomUUID()}`;
    await createDatabase(name, version);

    const db = await openTestDatabase({ name });

    expect(db.version).toBe(MIGRATIONS.length);
    await expectUsable(db, countsOf(await readFixture(version)));
  });

  it.each(VERSIONS)("backup versi %i tetap dapat dipulihkan", async (version) => {
    const file = new Blob([await readFile(`${FIXTURES}/backup-v${version}.zip`)]);
    const db = await openTestDatabase();
    const storage = new IdbBackupStorage(db);

    const backup = await storage.open(file, ignoreProgress);
    await storage.restore(backup, {}, ignoreProgress);

    expect(backup.manifest.schemaVersion).toBe(version);
    await expectUsable(db, countsOf(await readFixture(version)));
  });
});
