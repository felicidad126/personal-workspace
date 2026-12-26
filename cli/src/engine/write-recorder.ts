import type { Database } from "@/infrastructure/database/db";
import { observeWrites, type Row } from "@/infrastructure/database/observe-writes";
import { BACKUP_STORES, type BackupStore } from "@/modules/backup/model/backup-format";

export type { Row };

/** Isi satu record sebelum dan sesudah perintah. Yang tidak disebut berarti tidak ada. */
export interface RowChange {
  store: BackupStore;
  key: string;
  before?: Row;
  after?: Row;
}

interface RecordedWrite {
  store: BackupStore;
  key: string;
  before: Promise<Row | undefined>;
  after: Row | undefined;
}

const isRecorded = (store: string): store is BackupStore =>
  (BACKUP_STORES as string[]).includes(store);

const textOf = (row: Row | undefined): string => (row ? JSON.stringify(row) : "");

/**
 * Mencatat setiap record yang ditulis lewat `db` beserta isi sebelumnya, di dalam transaksi
 * yang sama. Perubahan dari aplikasi yang sedang terbuka memakai koneksi lain, sehingga
 * tidak pernah tercatat, dan tidak ikut hilang saat perintah dibatalkan.
 */
export class WriteRecorder {
  /** Pengganti koneksi aslinya. */
  readonly db: Database;
  #transactions: Promise<RecordedWrite[]>[] = [];

  constructor(db: Database) {
    this.db = observeWrites(db, (tx) => {
      const writes: RecordedWrite[] = [];
      this.#transactions.push(
        tx.done.then(
          () => writes,
          () => [],
        ),
      );
      return ({ store, key, row, target }) => {
        if (!isRecorded(store)) return;
        if (key === undefined) throw new Error("Pengosongan store tidak dapat dicatat");
        const before = target.get(key) as Promise<Row | undefined>;
        before.catch(() => undefined);
        writes.push({ store, key, before, after: row });
      };
    });
  }

  /** Perubahan sejak pemanggilan terakhir. Transaksi yang dibatalkan tidak dihitung. */
  async take(): Promise<RowChange[]> {
    const transactions = this.#transactions;
    this.#transactions = [];
    const changes = new Map<string, RowChange>();
    for (const { store, key, before, after } of (
      await Promise.all(transactions)
    ).flat()) {
      const id = `${store}/${key}`;
      const original = changes.has(id) ? changes.get(id)?.before : await before;
      changes.set(id, {
        store,
        key,
        ...(original && { before: original }),
        ...(after && { after }),
      });
    }
    return [...changes.values()].filter(
      ({ before, after }) => textOf(before) !== textOf(after),
    );
  }
}
