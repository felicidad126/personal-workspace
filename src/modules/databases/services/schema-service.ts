import { InputError, NotFoundError } from "@/core/errors";
import type { ID, Transaction } from "@/core/types";
import { newId } from "@/core/utilities";
import {
  convertValues,
  measureImpact,
  planChange,
  toProperty,
  validateDraft,
  type PropertyChange,
  type PropertyDraft,
  type SchemaImpact,
} from "../model/property-change";
import { cleanConfig, followChange } from "../model/view-config";
import type { DatabaseProperty, WorkspaceDatabase } from "../model/workspace-database";
import { requireDatabase, type DatabaseDeps } from "./database-deps";

const STORES = ["databases", "databaseRecords", "databaseViews"] as const;

/**
 * Mengubah property sebuah database. Record dan view disesuaikan dalam transaksi yang sama,
 * sehingga isinya tidak pernah bertentangan dengan definisi property-nya.
 */
export class SchemaService {
  readonly #deps: DatabaseDeps;

  constructor(deps: DatabaseDeps) {
    this.#deps = deps;
  }

  /** Property baru tampil sebagai kolom terakhir di semua view. */
  async add(databaseId: ID, draft: PropertyDraft): Promise<void> {
    const { transactions, databases, views } = this.#deps;
    await transactions.run(["databases", "databaseViews"], async (tx) => {
      const database = await requireDatabase(this.#deps, databaseId, tx);
      assertAccepted(draft, database.properties);
      const property = toProperty(newId(), draft);
      await databases.update(
        { ...database, properties: [...database.properties, property] },
        tx,
      );
      for (const view of await views.listByDatabase(databaseId, tx)) {
        const visibleProperties = [...view.visibleProperties, property.id];
        await views.update({ ...view, visibleProperties }, tx);
      }
    });
    this.#publishSaved(databaseId);
  }

  /**
   * Akibat perubahan bagi isi record, tanpa mengubah apa pun. `draft` kosong berarti
   * property dihapus.
   */
  async preview(
    databaseId: ID,
    propertyId: ID,
    draft?: PropertyDraft,
  ): Promise<SchemaImpact> {
    const database = await requireDatabase(this.#deps, databaseId);
    const property = requireProperty(database, propertyId);
    const change = draft && planChange(property, draft);
    const records = await this.#deps.records.listByDatabase(databaseId);
    return measureImpact(
      records.map(({ values }) => convertValues(values, property, change)),
    );
  }

  /** Mengubah nama, tipe, atau pilihan. Nilai yang tidak dapat dikonversi dikosongkan. */
  async change(databaseId: ID, propertyId: ID, draft: PropertyDraft): Promise<void> {
    await this.#deps.transactions.run(STORES, async (tx) => {
      const database = await requireDatabase(this.#deps, databaseId, tx);
      const property = requireProperty(database, propertyId);
      const others = database.properties.filter(({ id }) => id !== propertyId);
      assertAccepted(draft, others);
      await this.#migrate(database, property, planChange(property, draft), tx);
    });
    this.#publishSaved(databaseId);
  }

  /** Menghapus property beserta nilainya di semua record. */
  async remove(databaseId: ID, propertyId: ID): Promise<void> {
    await this.#deps.transactions.run(STORES, async (tx) => {
      const database = await requireDatabase(this.#deps, databaseId, tx);
      if (database.properties.length === 1) {
        throw new InputError("Database harus memiliki setidaknya satu kolom.");
      }
      const property = requireProperty(database, propertyId);
      await this.#migrate(database, property, undefined, tx);
    });
    this.#publishSaved(databaseId);
  }

  async #migrate(
    database: WorkspaceDatabase,
    property: DatabaseProperty,
    change: PropertyChange | undefined,
    tx: Transaction,
  ): Promise<void> {
    const { databases, records, views } = this.#deps;
    const properties = database.properties.flatMap((current) =>
      current.id === property.id ? (change?.after ?? []) : current,
    );
    await databases.update({ ...database, properties }, tx);

    for (const view of await views.listByDatabase(database.id, tx)) {
      const followed = change ? followChange(view, change) : view;
      await views.update(cleanConfig(followed, properties), tx);
    }

    const changed = (await records.listByDatabase(database.id, tx)).flatMap((record) => {
      const { values } = convertValues(record.values, property, change);
      return values === record.values ? [] : [{ ...record, values }];
    });
    await Promise.all(changed.map((record) => records.update(record, tx)));
  }

  #publishSaved(id: ID): void {
    this.#deps.events.publish({ type: "database.saved", id });
  }
}

function requireProperty({ properties }: WorkspaceDatabase, id: ID): DatabaseProperty {
  const property = properties.find((candidate) => candidate.id === id);
  if (!property) throw new NotFoundError("databases/properties", id);
  return property;
}

function assertAccepted(draft: PropertyDraft, others: readonly DatabaseProperty[]): void {
  const { name, options } = validateDraft(draft, others);
  const problem = name ?? options;
  if (problem) throw new InputError(problem);
}
