import type { StoreName } from "@/core/types";
import type { Database } from "./db";
import type { IdbTransaction } from "./transaction";

export type Row = Readonly<Record<string, unknown>>;

type WritableStore = ReturnType<IdbTransaction<"readwrite">["objectStore"]>;

export interface Write {
  store: StoreName;
  /** `undefined` bila seluruh isi store dikosongkan. */
  key: string | undefined;
  /** `undefined` bila record dihapus. */
  row: Row | undefined;
  /** Store di transaksi yang sama. Permintaan di sini berjalan sebelum penulisannya. */
  target: WritableStore;
}

/** Key utama record; `settings` dan `metadata` memakai `key`, sisanya `id`. */
export const keyOf = (row: object): string => {
  const { id, key } = row as { id?: string; key?: string };
  return id ?? key ?? "";
};

/**
 * Pengganti `db` yang melaporkan setiap penulisan. `observe` dipanggil sekali per transaksi
 * tulis dan mengembalikan penerima laporannya. Penulisan lewat koneksi lain tidak terlihat.
 */
export function observeWrites(
  db: Database,
  observe: (tx: IdbTransaction) => (write: Write) => void,
): Database {
  const observeTransaction = (tx: IdbTransaction): IdbTransaction => {
    const report = observe(tx);
    return override(tx, {
      objectStore: (name: StoreName) => {
        const target = tx.objectStore(name) as WritableStore;
        const note = (key: string | undefined, row?: Row) => {
          report({ store: name, key, row, target });
        };
        return override(target, {
          put: (row: Row) => {
            note(keyOf(row), row);
            return target.put(row);
          },
          add: (row: Row) => {
            note(keyOf(row), row);
            return target.add(row);
          },
          delete: (key: string) => {
            note(key);
            return target.delete(key);
          },
          clear: () => {
            note(undefined);
            return target.clear();
          },
        });
      },
    });
  };

  return override(db, {
    transaction: (stores: never, mode?: "readonly" | "readwrite") => {
      const tx = db.transaction(stores, mode);
      return mode === "readwrite"
        ? observeTransaction(tx as unknown as IdbTransaction)
        : tx;
    },
  });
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
