import { openDB, type IDBPDatabase } from "idb";
import { SchemaVersionError } from "@/core/errors";
import { toAppError } from "./errors";
import { MIGRATIONS } from "./migrations";
import { runMigrations, type MigrationList } from "./migrations/migration";
import type { WorkspaceDB } from "./schema";

export const DATABASE_NAME = "personal-workspace-db";

export type Database = IDBPDatabase<WorkspaceDB>;

export interface OpenDatabaseOptions {
  name?: string;
  migrations?: MigrationList;
  /** Tab lain masih memegang versi lama; pembukaan menunggu tab itu ditutup. */
  onBlocked?: () => void;
  /** Koneksi ini ditutup, karena tab lain membawa versi baru atau browser memutusnya. */
  onConnectionLost?: () => void;
}

/** Membuka database dan menaikkannya ke versi terkini. */
export async function openDatabase({
  name = DATABASE_NAME,
  migrations = MIGRATIONS,
  onBlocked,
  onConnectionLost,
}: OpenDatabaseOptions = {}): Promise<Database> {
  let migrationError: unknown;

  try {
    return await openDB<WorkspaceDB>(name, migrations.length, {
      upgrade(db, oldVersion, _newVersion, tx) {
        // idb tidak menunggu hasil callback ini. Tanpa abort eksplisit, migrasi async yang
        // gagal di tengah tetap akan di-commit.
        runMigrations(
          migrations,
          oldVersion,
          db as unknown as IDBPDatabase,
          tx as unknown as Parameters<typeof runMigrations>[3],
        ).catch((error: unknown) => {
          migrationError = error;
          try {
            tx.abort();
          } catch {
            // Sudah dibatalkan oleh browser karena request-nya gagal.
          }
        });
        // Kegagalan sudah dilaporkan lewat promise openDB.
        tx.done.catch(() => undefined);
      },
      blocked() {
        onBlocked?.();
      },
      blocking(_currentVersion, _blockedVersion, event) {
        (event.target as IDBDatabase).close();
        onConnectionLost?.();
      },
      terminated() {
        onConnectionLost?.();
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "VersionError") {
      throw new SchemaVersionError(
        "Database dibuat oleh versi aplikasi yang lebih baru",
        {
          cause: error,
        },
      );
    }
    throw toAppError(migrationError ?? error);
  }
}
