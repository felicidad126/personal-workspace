import type { DomainEvent } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import {
  runTransaction,
  type IdbTransaction,
} from "@/infrastructure/database/transaction";
import type { BackupStore } from "@/modules/backup/model/backup-format";
import { CliError } from "../errors";
import type { Row, RowChange } from "./write-recorder";

/** `rev` naik pada setiap penulisan, juga saat isinya dikembalikan seperti semula. */
const contentOf = (row: Row | undefined): string =>
  row ? JSON.stringify({ ...row, rev: undefined }) : "";

const revOf = (row: Row | undefined): number =>
  typeof row?.rev === "number" ? row.rev : 0;

/**
 * Mengembalikan semua record ke `before` dalam satu transaksi. Ditolak seluruhnya bila ada
 * yang sudah diubah pihak lain, agar perubahan itu tidak hilang.
 */
export async function revertChanges(
  db: Database,
  changes: readonly RowChange[],
): Promise<void> {
  if (changes.length === 0) return;
  const stores = [...new Set(changes.map(({ store }) => store))];
  await runTransaction(db, stores, "readwrite", async (tx) => {
    for (const { store, key, before, after } of changes) {
      const target = (tx as IdbTransaction<"readwrite">).objectStore(store);
      const current = (await target.get(key)) as Row | undefined;
      if (contentOf(current) !== contentOf(after)) {
        throw new CliError(
          "conflict",
          "Data ini sudah diubah lagi setelahnya, jadi tidak dapat dikembalikan tanpa menimpa perubahan itu.",
          { store, id: key },
        );
      }
      if (!before) await target.delete(key);
      else {
        // Aplikasi yang memegang versi lama harus tahu bahwa isinya berganti.
        const rev = Math.max(revOf(current), revOf(before)) + 1;
        await target.put("rev" in before ? { ...before, rev } : before);
      }
    }
  });
}

type RowEvent = Exclude<DomainEvent, { type: "workspace.restored" }>["type"];

const EVENTS: Partial<Record<BackupStore, { saved: RowEvent; deleted?: RowEvent }>> = {
  pages: { saved: "page.saved", deleted: "page.deleted" },
  tasks: { saved: "task.saved", deleted: "task.deleted" },
  projects: { saved: "project.saved", deleted: "project.deleted" },
  databases: { saved: "database.saved", deleted: "database.deleted" },
  databaseRecords: { saved: "record.saved", deleted: "record.deleted" },
  databaseViews: { saved: "view.saved" },
};

/** Event yang akan diterbitkan service bila perubahan ini dibuat lewat aplikasi. */
export const eventsOf = (changes: readonly RowChange[]): DomainEvent[] =>
  changes.flatMap(({ store, key, after }) => {
    const type = after ? EVENTS[store]?.saved : EVENTS[store]?.deleted;
    return type ? [{ type, id: key }] : [];
  });

export interface ChangeSummary {
  action: "created" | "updated" | "deleted";
  type: string;
  id: string;
  title?: string;
}

const TYPES: Partial<Record<BackupStore, string>> = {
  pages: "note",
  tasks: "task",
  projects: "project",
  databases: "database",
  databaseRecords: "record",
  settings: "setting",
};

/** Perubahan yang berarti bagi pengguna; riwayat dan tampilan tabel tidak disebut. */
export async function summarizeChanges(
  db: Database,
  changes: readonly RowChange[],
): Promise<ChangeSummary[]> {
  const databases = new Map<unknown, Row>();
  if (changes.some(({ store }) => store === "databaseRecords")) {
    for (const row of (await db.getAll("databases")) as unknown as Row[]) {
      databases.set(row.id, row);
    }
    for (const { store, key, before } of changes) {
      if (store === "databases" && before) databases.set(key, before);
    }
  }

  return changes.flatMap(({ store, key, before, after }) => {
    const type = TYPES[store];
    const row = after ?? before;
    if (!type || !row) return [];
    const title =
      store === "databaseRecords"
        ? firstValueOf(row, databases.get(row.databaseId))
        : titleOf(row);
    return [
      {
        action: !before ? "created" : after ? "updated" : "deleted",
        type,
        id: key,
        ...(title && { title }),
      },
    ];
  });
}

function titleOf(row: Row): string | undefined {
  const title = row.title ?? row.name;
  return typeof title === "string" ? title || "Tanpa judul" : undefined;
}

/** Isi kolom pertama, yang di tabel berperan sebagai nama baris. */
function firstValueOf(record: Row, database: Row | undefined): string | undefined {
  const [first] = (database?.properties ?? []) as { id: string }[];
  const value = first && (record.values as Row)[first.id];
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : undefined;
}
