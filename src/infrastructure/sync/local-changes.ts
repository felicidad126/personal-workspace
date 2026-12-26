import {
  isSyncStore,
  SYNC_STORES,
  type PushChange,
  type SyncStore,
} from "@/modules/sync/model/protocol";
import type { ID } from "@/core/types";
import type { Database } from "../database/db";
import type { Row } from "../database/observe-writes";
import type { RowKey } from "./apply-changes";
import { stampOf, type Base, type SyncStateStore } from "./sync-store";

const ROWS_PER_BATCH = 500;
const KEYS_PER_CHECK = 200;

/** Satu record yang berbeda dari versi terakhir di server. */
export interface LocalChange extends PushChange {
  /** Penanda versi yang akan dikirim, atau "" bila dihapus. */
  stamp: string;
  /** Sejauh yang diketahui, record ini tidak ada di server. */
  isNew: boolean;
}

const idOf = ({ store, key }: RowKey): string => `${store}/${key}`;

const isChanged = (row: Row | undefined, base: Base | undefined): boolean =>
  row ? stampOf(row) !== base?.stamp : Boolean(base?.row);

/** Mengetahui record mana di perangkat ini yang belum dikirim ke server. */
export class LocalChanges {
  readonly #db: Database;
  readonly #state: SyncStateStore;
  /** Record yang mungkin berubah; diperiksa lagi sebelum dikirim. */
  readonly #suspects = new Map<string, RowKey>();
  #needsScan = true;

  constructor(db: Database, state: SyncStateStore) {
    this.#db = db;
    this.#state = state;
  }

  get count(): number {
    return this.#suspects.size;
  }

  get keys(): RowKey[] {
    return [...this.#suspects.values()];
  }

  add(keys: Iterable<{ store: string; key: ID }>): void {
    for (const { store, key } of keys) {
      if (isSyncStore(store)) this.#suspects.set(idOf({ store, key }), { store, key });
    }
  }

  /** Meminta semua record diperiksa, bukan hanya yang diketahui berubah. */
  invalidate(): void {
    this.#needsScan = true;
  }

  /** Setelah ini `keys` hanya berisi record yang benar-benar berbeda. */
  async refresh(): Promise<void> {
    if (this.#needsScan) {
      this.#needsScan = false;
      try {
        for (const store of SYNC_STORES) await this.#scan(store);
      } catch (error) {
        this.#needsScan = true;
        throw error;
      }
    }
    const { keys } = this;
    for (let start = 0; start < keys.length; start += KEYS_PER_CHECK) {
      const part = keys.slice(start, start + KEYS_PER_CHECK);
      const changed = new Set((await this.read(part)).map(idOf));
      for (const key of part) {
        if (!changed.has(idOf(key))) this.#suspects.delete(idOf(key));
      }
    }
  }

  /** Isi terkini dari `keys` yang berbeda dengan server. */
  async read(keys: readonly RowKey[]): Promise<LocalChange[]> {
    if (keys.length === 0) return [];
    const bases = await this.#state.bases(keys);
    const tx = this.#db.transaction([...new Set(keys.map(({ store }) => store))]);
    const rows = (await Promise.all(
      keys.map(({ store, key }) => tx.objectStore(store).get(key)),
    )) as unknown as (Row | undefined)[];
    return keys.flatMap(({ store, key }, index) => {
      const [row, base] = [rows[index], bases[index]];
      if (!isChanged(row, base)) return [];
      const stamp = row ? stampOf(row) : "";
      const isNew = !base?.row;
      return [{ store, key, base: base?.seq ?? 0, row: row ?? null, stamp, isNew }];
    });
  }

  async #scan(store: SyncStore): Promise<void> {
    const stamps = new Map<ID, Pick<Base, "stamp"> & { isDeleted: boolean }>();
    for await (const bases of this.#state.batches(store)) {
      for (const { key, stamp, row } of bases) {
        stamps.set(key, { stamp, isDeleted: row === null });
      }
    }
    let range: IDBKeyRange | undefined;
    for (;;) {
      const rows = (await this.#db.getAll(
        store,
        range,
        ROWS_PER_BATCH,
      )) as unknown as (Row & { id: ID })[];
      for (const row of rows) {
        if (stamps.get(row.id)?.stamp !== stampOf(row))
          this.add([{ store, key: row.id }]);
        stamps.delete(row.id);
      }
      const last = rows.at(-1);
      if (!last || rows.length < ROWS_PER_BATCH) break;
      range = IDBKeyRange.lowerBound(last.id, true);
    }
    for (const [key, { isDeleted }] of stamps) if (!isDeleted) this.add([{ store, key }]);
  }
}
