import type { BaseEntity, ID, NewEntity } from "./entity";
import type { StoreName } from "./store-name";

declare const transactionBrand: unique symbol;

/**
 * Transaksi yang sedang berjalan. Isinya sengaja tidak terlihat: service hanya
 * meneruskannya ke repository.
 */
export interface Transaction {
  readonly [transactionBrand]: true;
}

export interface TransactionRunner {
  /**
   * Menjalankan `work` dalam satu transaksi readwrite atas semua `stores`. Promise selesai
   * setelah commit; bila `work` gagal, seluruh perubahan dibatalkan.
   *
   * Di dalam `work` jangan menunggu apa pun selain operasi repository. IndexedDB menutup
   * transaksi begitu tidak ada request yang berjalan.
   */
  run<T>(stores: readonly StoreName[], work: (tx: Transaction) => Promise<T>): Promise<T>;
}

/**
 * Operasi dasar untuk entity ber-`rev`. Tanpa `tx`, setiap method memakai transaksinya
 * sendiri.
 */
export interface EntityRepository<T extends BaseEntity> {
  get(id: ID, tx?: Transaction): Promise<T | undefined>;
  list(tx?: Transaction): Promise<T[]>;
  /**
   * Semua entity dalam potongan paling banyak `size`, tanpa urutan tertentu. Setiap potongan
   * dibaca dengan transaksi sendiri, sehingga UI tetap berjalan di antaranya.
   */
  batches(size: number): AsyncIterable<T[]>;
  create(input: NewEntity<T>, tx?: Transaction): Promise<T>;
  /**
   * Menyimpan `entity` dan mengembalikan versi barunya. Gagal dengan `StaleWriteError`
   * bila `entity.rev` bukan versi terakhir, dan `NotFoundError` bila sudah dihapus.
   */
  update(entity: T, tx?: Transaction): Promise<T>;
  /** Tidak melakukan apa pun bila entity tidak ada. */
  delete(id: ID, tx?: Transaction): Promise<void>;
}
