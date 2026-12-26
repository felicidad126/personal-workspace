import { keyOf } from "@/infrastructure/backup/backup-rows";
import type { Database } from "@/infrastructure/database/db";
import type { IdbTransaction } from "@/infrastructure/database/transaction";
import { BACKUP_STORES, type BackupStore } from "@/modules/backup/model/backup-format";

export type Row = Readonly<Record<string, unknown>>;

/** Isi satu record sebelum dan sesudah perintah. Yang tidak disebut berarti tidak ada. */
export interface RowChange {
  store: BackupStore;
  key: string;
  before?: Row;
  after?: Row;
}

interface Write {
  store: BackupStore;
  key: string;
  before: Promise<Row | undefined>;
  after: Row | undefined;
}

type WritableStore = ReturnType<IdbTransaction<"readwrite">["objectStore"]>;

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
  #transactions: Promise<Write[]>[] = [];

  constructor(db: Database) {
    this.db = override(db, {
      transaction: (stores: never, mode?: "readonly" | "readwrite") => {
        const tx = db.transaction(stores, mode);
        return mode === "readwrite" ? this.#record(tx as unknown as IdbTransaction) : tx;
      },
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

  #record(tx: IdbTransaction): IdbTransaction {
    const writes: Write[] = [];
    this.#transactions.push(
      tx.done.then(
        () => writes,
        () => [],
      ),
    );
    return override(tx, {
      objectStore: (name: string) => {
        const store = tx.objectStore(name) as WritableStore;
        if (!isRecorded(name)) return store;
        const note = (key: string, after: Row | undefined) => {
          // Dijalankan IndexedDB sebelum penulisan di bawahnya, karena diminta lebih dulu.
          const before = store.get(key) as Promise<Row | undefined>;
          before.catch(() => undefined);
          writes.push({ store: name, key, before, after });
        };
        return override(store, {
          put: (row: Row) => {
            note(keyOf(row), row);
            return store.put(row);
          },
          add: (row: Row) => {
            note(keyOf(row), row);
            return store.add(row);
          },
          delete: (key: string) => {
            note(key, undefined);
            return store.delete(key);
          },
          clear: () => {
            throw new Error("Pengosongan store tidak dapat dicatat");
          },
        });
      },
    });
  }
}

/** Objek yang sama dengan beberapa method diganti. */
const override = <T extends object>(target: T, methods: Record<string, unknown>): T =>
  new Proxy(target, {
    get(_target, name) {
      if (typeof name === "string" && Object.hasOwn(methods, name)) return methods[name];
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
