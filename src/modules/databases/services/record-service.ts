import { InputError, NotFoundError } from "@/core/errors";
import type { ID, Transaction } from "@/core/types";
import { systemClock, type Clock } from "@/core/utilities";
import type { DatabaseRecord } from "../model/database-record";
import {
  createValueReader,
  isEmptyValue,
  valueSchemaFor,
  type PropertyValue,
  type RecordValues,
} from "../model/property-value";
import type { WorkspaceDatabase } from "../model/workspace-database";
import { requireDatabase, type DatabaseDeps } from "./database-deps";

/** Record yang siap ditampilkan: semua nilainya cocok dengan definisi property. */
export type DatabaseRow = Pick<DatabaseRecord, "id" | "rev"> & { values: RecordValues };

const STORES = ["databases", "databaseRecords"] as const;

export class RecordService {
  readonly #deps: DatabaseDeps;
  readonly #clock: Clock;

  constructor(deps: DatabaseDeps & { clock?: Clock }) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  /** Semua baris sesuai urutan yang diatur pengguna. */
  async list(database: WorkspaceDatabase): Promise<DatabaseRow[]> {
    const records = await this.#deps.records.listByDatabase(database.id);
    const read = createValueReader(database.properties);
    return records.map(({ id, rev, values }) => ({ id, rev, values: read(values) }));
  }

  /** Baris baru berada di urutan terakhir. */
  async create(
    databaseId: ID,
    values: Readonly<Record<ID, PropertyValue>> = {},
  ): Promise<ID> {
    const { workspaceId, transactions, records, events } = this.#deps;
    const { id } = await transactions.run(STORES, async (tx) => {
      const database = await requireDatabase(this.#deps, databaseId, tx);
      const filled = Object.entries(values).filter(([, value]) => !isEmptyValue(value));
      for (const [propertyId, value] of filled) assertValid(database, propertyId, value);
      // Selalu setelah baris terakhir, juga bila keduanya dibuat pada milidetik yang sama.
      const last = await records.lastPosition(databaseId, tx);
      const position = Math.max(this.#clock(), (last ?? -Infinity) + 1);
      return records.create(
        {
          workspaceId,
          databaseId,
          values: Object.fromEntries(filled),
          position,
        },
        tx,
      );
    });
    events.publish({ type: "record.saved", id });
    return id;
  }

  /**
   * Mengisi satu sel pada versi terbaru, sehingga dua tab yang mengubah sel berbeda tidak
   * saling menimpa. `undefined` mengosongkannya.
   */
  async setValue(
    id: ID,
    propertyId: ID,
    value: PropertyValue | undefined,
  ): Promise<void> {
    const { transactions, records } = this.#deps;
    await transactions.run(STORES, async (tx) => {
      const record = await this.#require(id, tx);
      const database = await requireDatabase(this.#deps, record.databaseId, tx);
      const entries = Object.entries(record.values).filter(([key]) => key !== propertyId);
      if (!isEmptyValue(value)) {
        assertValid(database, propertyId, value);
        entries.push([propertyId, value]);
      }
      await records.update({ ...record, values: Object.fromEntries(entries) }, tx);
    });
    this.#publishSaved(id);
  }

  /** Menukar urutan dua baris. */
  async swap(firstId: ID, secondId: ID): Promise<void> {
    const { transactions, records } = this.#deps;
    await transactions.run(["databaseRecords"], async (tx) => {
      const first = await this.#require(firstId, tx);
      const second = await this.#require(secondId, tx);
      await records.update({ ...first, position: second.position }, tx);
      await records.update({ ...second, position: first.position }, tx);
    });
    this.#publishSaved(firstId);
    this.#publishSaved(secondId);
  }

  async delete(id: ID): Promise<void> {
    await this.#deps.records.delete(id);
    this.#deps.events.publish({ type: "record.deleted", id });
  }

  async #require(id: ID, tx: Transaction): Promise<DatabaseRecord> {
    const record = await this.#deps.records.get(id, tx);
    if (!record) throw new NotFoundError("databaseRecords", id);
    return record;
  }

  #publishSaved(id: ID): void {
    this.#deps.events.publish({ type: "record.saved", id });
  }
}

/** Definisi property bisa berubah di tab lain setelah nilainya diketik. */
function assertValid({ properties }: WorkspaceDatabase, id: ID, value: unknown): void {
  const property = properties.find((candidate) => candidate.id === id);
  if (!property) throw new InputError("Kolom ini sudah dihapus di tab lain.");
  const { error } = valueSchemaFor(property).safeParse(value);
  if (error) {
    const reason = error.issues[0]?.message ?? "";
    throw new InputError(`Isi kolom “${property.name}” tidak dapat disimpan. ${reason}`);
  }
}
