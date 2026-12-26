import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { ID, Timestamp } from "@/core/types";
import { SYNC_DATABASE_NAME, type SyncStore } from "@/modules/sync/model/protocol";
import type { Row } from "../database/observe-writes";
import { toAppError } from "../database/errors";

const ROWS_PER_BATCH = 500;

/** Versi satu record yang terakhir diketahui sama-sama dimiliki perangkat ini dan server. */
export interface Base {
  store: SyncStore;
  key: ID;
  /** 0 bila sudah dikirim tetapi belum pasti diterima. */
  seq: number;
  /** `stampOf` record di perangkat ini yang isinya sama dengan `row`, atau "" bila berbeda. */
  stamp: string;
  /** `null` bila server mencatatnya sebagai terhapus. */
  row: Row | null;
}

/** Hubungan perangkat ini dengan satu server. */
export interface SyncLink {
  serverId: string;
  deviceId: ID;
  /** `seq` terakhir yang sudah diterapkan di perangkat ini. */
  cursor: number;
  /** Semua data di server sudah pernah diunduh. */
  isComplete: boolean;
  lastSyncedAt?: Timestamp;
}

interface SyncSchema extends DBSchema {
  bases: { key: [SyncStore, ID]; value: Base };
  link: { key: "link"; value: SyncLink };
}

/** Berubah setiap kali record ditulis. */
export const stampOf = (row: Row): string =>
  `${Number(row.rev ?? 0)}:${Number(row.updatedAt ?? 0)}`;

/**
 * Catatan sinkronisasi. Databasenya terpisah dari data pengguna, sehingga tidak ikut
 * dicadangkan dan tidak menaikkan versi skema aplikasi.
 */
export class SyncStateStore {
  readonly #db: IDBPDatabase<SyncSchema>;

  private constructor(db: IDBPDatabase<SyncSchema>) {
    this.#db = db;
  }

  static async open(name = SYNC_DATABASE_NAME): Promise<SyncStateStore> {
    try {
      const db = await openDB<SyncSchema>(name, 1, {
        upgrade(target) {
          target.createObjectStore("bases", { keyPath: ["store", "key"] });
          target.createObjectStore("link");
        },
        blocking(_currentVersion, _blockedVersion, event) {
          (event.target as IDBDatabase).close();
        },
      });
      return new SyncStateStore(db);
    } catch (error) {
      throw toAppError(error);
    }
  }

  static delete(name = SYNC_DATABASE_NAME): Promise<void> {
    return deleteDB(name);
  }

  close(): void {
    this.#db.close();
  }

  link(): Promise<SyncLink | undefined> {
    return this.#db.get("link", "link");
  }

  async updateLink(changes: Partial<SyncLink>): Promise<void> {
    const tx = this.#db.transaction("link", "readwrite");
    const link = await tx.store.get("link");
    if (link) await tx.store.put({ ...link, ...changes }, "link");
    await tx.done;
  }

  /** Memulai dari awal: semua yang ada di perangkat ini dianggap belum pernah dikirim. */
  async startOver(link: SyncLink): Promise<void> {
    const tx = this.#db.transaction(["bases", "link"], "readwrite");
    await Promise.all([
      tx.objectStore("bases").clear(),
      tx.objectStore("link").put(link, "link"),
      tx.done,
    ]);
  }

  async bases(
    keys: readonly { store: SyncStore; key: ID }[],
  ): Promise<(Base | undefined)[]> {
    const { store } = this.#db.transaction("bases");
    return Promise.all(keys.map((item) => store.get([item.store, item.key])));
  }

  /** `undefined` menghapus catatannya. `cursor` ikut disimpan di transaksi yang sama. */
  async save(
    bases: Iterable<{ store: SyncStore; key: ID; base: Base | undefined }>,
    cursor?: number,
  ): Promise<void> {
    const tx = this.#db.transaction(["bases", "link"], "readwrite");
    const target = tx.objectStore("bases");
    for (const { store, key, base } of bases) {
      void (base ? target.put(base) : target.delete([store, key]));
    }
    if (cursor !== undefined) {
      const link = await tx.objectStore("link").get("link");
      if (link) void tx.objectStore("link").put({ ...link, cursor }, "link");
    }
    await tx.done;
  }

  /** Semua catatan satu store, terurut menurut key. */
  async *batches(store: SyncStore): AsyncGenerator<Base[]> {
    let after: ID = "";
    for (;;) {
      const range = IDBKeyRange.bound([store, after], [store, "\uffff"], true);
      const bases = await this.#db.getAll("bases", range, ROWS_PER_BATCH);
      if (bases.length > 0) yield bases;
      const last = bases.at(-1);
      if (!last || bases.length < ROWS_PER_BATCH) return;
      after = last.key;
    }
  }
}
