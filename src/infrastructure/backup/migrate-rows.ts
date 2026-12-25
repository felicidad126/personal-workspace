import { deleteDB } from "idb";
import { ImportError } from "@/core/errors";
import { BACKUP_STORES, type BackupStore } from "@/modules/backup/model/backup-format";
import { openDatabase } from "../database/db";
import type { MigrationList } from "../database/migrations/migration";
import { runTransaction, type IdbTransaction } from "../database/transaction";

type RawRows = Record<BackupStore, unknown[]>;

const TEMPORARY_DATABASE = "personal-workspace-migration";

/**
 * Menaikkan isi backup lama ke skema terkini. Isinya ditulis ke database sementara versi
 * lama, lalu database itu dibuka dengan versi terkini, sehingga yang berjalan adalah migrasi
 * yang sama persis dengan yang dipakai data di perangkat.
 */
export async function migrateRows(
  rows: RawRows,
  fromVersion: number,
  migrations: MigrationList,
): Promise<RawRows> {
  await deleteDB(TEMPORARY_DATABASE);
  try {
    const old = await openDatabase({
      name: TEMPORARY_DATABASE,
      migrations: migrations.slice(0, fromVersion),
    });
    const oldStores = BACKUP_STORES.filter((name) => old.objectStoreNames.contains(name));
    await runTransaction(old, oldStores, "readwrite", async (tx) => {
      const writable = tx as IdbTransaction<"readwrite">;
      for (const store of oldStores) {
        await Promise.all(
          rows[store].map(async (row) => writable.objectStore(store).put(row)),
        );
      }
    }).finally(() => {
      old.close();
    });

    const current = await openDatabase({ name: TEMPORARY_DATABASE, migrations });
    try {
      const migrated = {} as RawRows;
      for (const store of BACKUP_STORES) migrated[store] = await current.getAll(store);
      return migrated;
    } finally {
      current.close();
    }
  } catch (error) {
    throw new ImportError("damaged", `Isi versi ${fromVersion} gagal dinaikkan`, {
      cause: error,
    });
  } finally {
    await deleteDB(TEMPORARY_DATABASE);
  }
}
