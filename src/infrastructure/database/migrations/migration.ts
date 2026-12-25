import type { IDBPDatabase, IDBPTransaction } from "idb";

/**
 * Satu langkah kenaikan versi, dijalankan di dalam transaksi `versionchange`.
 *
 * Tipe database sengaja tidak memakai `WorkspaceDB`: tipe itu selalu menggambarkan versi
 * terkini, sedangkan migrasi lama bekerja pada struktur versi lama.
 */
export type Migration = (
  db: IDBPDatabase,
  tx: IDBPTransaction<unknown, string[], "versionchange">,
) => void | Promise<void>;

/** `migrations[0]` menaikkan database kosong ke versi 1, dan seterusnya. */
export type MigrationList = readonly Migration[];

export async function runMigrations(
  migrations: MigrationList,
  oldVersion: number,
  db: IDBPDatabase,
  tx: IDBPTransaction<unknown, string[], "versionchange">,
): Promise<void> {
  for (const migrate of migrations.slice(oldVersion)) {
    await migrate(db, tx);
  }
}
