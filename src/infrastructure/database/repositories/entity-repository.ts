import type { IndexKey, IndexNames } from "idb";
import type { z } from "@/core/validation";
import { NotFoundError, StaleWriteError, ValidationError } from "@/core/errors";
import type {
  BaseEntity,
  EntityRepository,
  ID,
  NewEntity,
  Transaction,
} from "@/core/types";
import {
  applyPatch,
  newId,
  systemClock,
  type Clock,
  type IdGenerator,
  type Patch,
} from "@/core/utilities";
import type { Database } from "../db";
import {
  ENTITY_SCHEMAS,
  type EntityOf,
  type EntityStoreName,
  type WorkspaceDB,
} from "../schema";
import { withStore, type IdbTransaction } from "../transaction";

export interface EntityRepositoryOptions {
  clock?: Clock;
  newId?: IdGenerator;
  /**
   * Dipanggil untuk record tidak valid yang dilewati saat membaca daftar. Satu record rusak
   * tidak boleh membuat seluruh daftar tidak dapat dibuka, tetapi harus tetap dilaporkan.
   */
  onInvalidRecord: (error: ValidationError) => void;
}

/** Repository generik untuk store yang isinya entity ber-`rev`. */
export class IdbEntityRepository<S extends EntityStoreName> implements EntityRepository<
  EntityOf<S>
> {
  readonly #db: Database;
  readonly #store: S;
  readonly #schema: z.ZodType<EntityOf<S>>;
  readonly #clock: Clock;
  readonly #newId: IdGenerator;
  readonly #onInvalidRecord: (error: ValidationError) => void;

  constructor(db: Database, store: S, options: EntityRepositoryOptions) {
    this.#db = db;
    this.#store = store;
    this.#schema = ENTITY_SCHEMAS[store] as unknown as z.ZodType<EntityOf<S>>;
    this.#clock = options.clock ?? systemClock;
    this.#newId = options.newId ?? newId;
    this.#onInvalidRecord = options.onInvalidRecord;
  }

  get(id: ID, tx?: Transaction): Promise<EntityOf<S> | undefined> {
    return this.#read(tx, async (active) => {
      const raw: unknown = await active.objectStore(this.#store).get(id);
      return raw === undefined ? undefined : this.#parse(raw);
    });
  }

  list(
    tx?: Transaction,
    onInvalidRecord = this.#onInvalidRecord,
  ): Promise<EntityOf<S>[]> {
    return this.#read(tx, async (active) =>
      this.#parseAll(await active.objectStore(this.#store).getAll(), onInvalidRecord),
    );
  }

  async *batches(size: number): AsyncGenerator<EntityOf<S>[]> {
    let range: IDBKeyRange | undefined;
    for (;;) {
      const raw = await this.#read(undefined, (active) =>
        active.objectStore(this.#store).getAll(range, size),
      );
      if (raw.length > 0) yield this.#parseAll(raw, this.#onInvalidRecord);
      const last = raw.at(-1) as BaseEntity | undefined;
      if (!last || raw.length < size) return;
      range = IDBKeyRange.lowerBound(last.id, true);
    }
  }

  /** Membaca lewat index, terurut menurut key index tersebut. */
  listByIndex<I extends IndexNames<WorkspaceDB, S>>(
    index: I,
    query: IndexKey<WorkspaceDB, S, I> | IDBKeyRange,
    tx?: Transaction,
  ): Promise<EntityOf<S>[]> {
    return this.#read(tx, async (active) =>
      this.#parseAll(
        await active
          .objectStore(this.#store)
          .index(index as string)
          .getAll(query as IDBValidKey | IDBKeyRange),
        this.#onInvalidRecord,
      ),
    );
  }

  /**
   * Paling banyak `limit` entity yang lolos `matches`, mulai dari key index terbesar.
   * Berhenti membaca begitu jumlahnya cukup.
   */
  listLatest(
    index: IndexNames<WorkspaceDB, S>,
    limit: number,
    matches: (entity: EntityOf<S>) => boolean,
  ): Promise<EntityOf<S>[]> {
    return this.#read(undefined, async (active) => {
      const found: EntityOf<S>[] = [];
      let cursor = await active
        .objectStore(this.#store)
        .index(index)
        .openCursor(null, "prev");
      while (cursor && found.length < limit) {
        const entities = this.#parseAll([cursor.value], this.#onInvalidRecord);
        found.push(...entities.filter(matches));
        cursor = await cursor.continue();
      }
      return found;
    });
  }

  /** Key terbesar pada rentang index, tanpa membaca record-nya. */
  lastIndexKey<I extends IndexNames<WorkspaceDB, S>>(
    index: I,
    range: IDBKeyRange,
    tx?: Transaction,
  ): Promise<IndexKey<WorkspaceDB, S, I> | undefined> {
    return this.#read(tx, async (active) => {
      const cursor = await active
        .objectStore(this.#store)
        .index(index as string)
        .openKeyCursor(range, "prev");
      return cursor?.key as IndexKey<WorkspaceDB, S, I> | undefined;
    });
  }

  countByIndex(
    index: IndexNames<WorkspaceDB, S>,
    key: ID,
    tx?: Transaction,
  ): Promise<number> {
    return this.#read(tx, (active) =>
      active.objectStore(this.#store).index(index).count(key),
    );
  }

  create(input: NewEntity<EntityOf<S>>, tx?: Transaction): Promise<EntityOf<S>> {
    return this.#write(tx, async (active) => {
      const now = this.#clock();
      const entity = this.#parse({
        ...input,
        id: input.id ?? this.#newId(),
        createdAt: input.createdAt ?? now,
        updatedAt: input.updatedAt ?? now,
        rev: 1,
      });
      await this.#writable(active).add(entity);
      return entity;
    });
  }

  update(entity: EntityOf<S>, tx?: Transaction): Promise<EntityOf<S>> {
    return this.#write(tx, async (active) => {
      const store = this.#writable(active);
      const current = (await store.get(entity.id)) as BaseEntity | undefined;
      if (!current) throw new NotFoundError(this.#store, entity.id);
      if (current.rev !== entity.rev) {
        throw new StaleWriteError(this.#store, entity.id, entity.rev, current.rev);
      }
      const next = this.#parse({
        ...entity,
        createdAt: current.createdAt,
        updatedAt: this.#clock(),
        rev: current.rev + 1,
      });
      await store.put(next);
      return next;
    });
  }

  /**
   * Mengubah keterangan pada versi terbaru. `updatedAt` dibiarkan karena isi entity itu
   * sendiri tidak berubah.
   */
  annotate(id: ID, changes: Patch<EntityOf<S>>, tx: Transaction): Promise<void> {
    return this.#write(tx, async (active) => {
      const store = this.#writable(active);
      const current: unknown = await store.get(id);
      if (current === undefined) throw new NotFoundError(this.#store, id);
      const entity = this.#parse(current);
      await store.put(applyPatch(entity, { ...changes, rev: entity.rev + 1 }));
    });
  }

  delete(id: ID, tx?: Transaction): Promise<void> {
    return this.#write(tx, (active) => this.#writable(active).delete(id));
  }

  /** Menghapus semua entity dengan `key` pada index, termasuk yang tidak lolos skema. */
  deleteByIndex(
    index: IndexNames<WorkspaceDB, S>,
    key: ID,
    tx: Transaction,
  ): Promise<void> {
    return this.#write(tx, async (active) => {
      const store = this.#writable(active);
      const ids = await store.index(index).getAllKeys(key);
      await Promise.all(ids.map((id) => store.delete(id)));
    });
  }

  /**
   * Mengosongkan `field` pada semua entity yang menunjuk ke `id`, dan mengembalikan ID-nya.
   * `updatedAt` dibiarkan karena bukan pengguna yang mengubah entity itu.
   */
  clearReference(
    index: IndexNames<WorkspaceDB, S>,
    field: keyof EntityOf<S> & string,
    id: ID,
    tx: Transaction,
  ): Promise<ID[]> {
    return this.#write(tx, async (active) => {
      const store = this.#writable(active);
      const rows = (await store.index(index).getAll(id)) as BaseEntity[];
      for (const row of rows) {
        const next: Record<string, unknown> = { ...row, rev: row.rev + 1 };
        Reflect.deleteProperty(next, field);
        await store.put(next);
      }
      return rows.map((row) => row.id);
    });
  }

  #writable(tx: IdbTransaction) {
    return (tx as IdbTransaction<"readwrite">).objectStore(this.#store);
  }

  #read<T>(
    tx: Transaction | undefined,
    work: (active: IdbTransaction) => Promise<T>,
  ): Promise<T> {
    return withStore(this.#db, this.#store, "readonly", tx, work);
  }

  #write<T>(
    tx: Transaction | undefined,
    work: (active: IdbTransaction) => Promise<T>,
  ): Promise<T> {
    return withStore(this.#db, this.#store, "readwrite", tx, work);
  }

  #parse(raw: unknown): EntityOf<S> {
    const result = this.#schema.safeParse(raw);
    if (result.success) return result.data;
    const id = (raw as { id?: unknown }).id;
    throw new ValidationError(`Data ${this.#store}/${String(id)} tidak valid`, {
      cause: result.error,
    });
  }

  #parseAll(
    rows: unknown[],
    onInvalidRecord: (error: ValidationError) => void,
  ): EntityOf<S>[] {
    return rows.flatMap((raw) => {
      try {
        return [this.#parse(raw)];
      } catch (error) {
        onInvalidRecord(error as ValidationError);
        return [];
      }
    });
  }
}
