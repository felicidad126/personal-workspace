import type { IDBPTransaction } from "idb";
import type { StoreName, Transaction, TransactionRunner } from "@/core/types";
import type { Database } from "./db";
import { toAppError } from "./errors";

/** Transaksi idb tanpa tipe per store, untuk kode yang bekerja pada store mana pun. */
export type IdbTransaction<Mode extends IDBTransactionMode = IDBTransactionMode> =
  IDBPTransaction<unknown, string[], Mode>;

/**
 * Menjalankan `work` dalam satu transaksi. Hasilnya baru dikembalikan setelah commit; bila
 * `work` gagal, transaksi dibatalkan dan error aslinya yang dilempar.
 */
export async function runTransaction<T>(
  db: Database,
  stores: readonly StoreName[],
  mode: "readonly" | "readwrite",
  work: (tx: IdbTransaction) => Promise<T>,
): Promise<T> {
  let tx: IdbTransaction;
  try {
    tx = db.transaction([...stores], mode) as unknown as IdbTransaction;
  } catch (error) {
    throw toAppError(error);
  }

  // `done` bisa gagal saat `work` masih berjalan; tandai sudah ditangani sejak awal.
  tx.done.catch(() => undefined);

  try {
    const result = await work(tx);
    await tx.done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // Sudah selesai atau sudah dibatalkan oleh browser.
    }
    throw toAppError(error);
  }
}

/**
 * Menjalankan operasi satu store: ikut `tx` bila pemanggil memberikannya, atau memakai
 * transaksi sendiri.
 */
export function withStore<T>(
  db: Database,
  store: StoreName,
  mode: "readonly" | "readwrite",
  tx: Transaction | undefined,
  work: (active: IdbTransaction) => Promise<T>,
): Promise<T> {
  return tx
    ? work(tx as unknown as IdbTransaction)
    : runTransaction(db, [store], mode, work);
}

export class IdbTransactionRunner implements TransactionRunner {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  run<T>(
    stores: readonly StoreName[],
    work: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return runTransaction(this.#db, stores, "readwrite", (tx) =>
      work(tx as unknown as Transaction),
    );
  }
}
