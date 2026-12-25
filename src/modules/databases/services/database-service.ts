import type { ID } from "@/core/types";
import { newId } from "@/core/utilities";
import { newTableView } from "../model/database-view";
import type { WorkspaceDatabase } from "../model/workspace-database";
import { acceptDatabaseName, requireDatabase, type DatabaseDeps } from "./database-deps";

export interface DatabaseSummary {
  database: WorkspaceDatabase;
  recordCount: number;
}

/** Membuat, mengganti nama, dan menghapus database secara utuh. */
export class DatabaseService {
  readonly #deps: DatabaseDeps;

  constructor(deps: DatabaseDeps) {
    this.#deps = deps;
  }

  get(id: ID): Promise<WorkspaceDatabase | undefined> {
    return this.#deps.databases.get(id);
  }

  /** Terurut menurut nama. */
  async list(): Promise<DatabaseSummary[]> {
    const { databases, records } = this.#deps;
    const summaries = await Promise.all(
      (await databases.list()).map(async (database) => ({
        database,
        recordCount: await records.countByDatabase(database.id),
      })),
    );
    return summaries.sort((a, b) => a.database.name.localeCompare(b.database.name, "id"));
  }

  /** Database baru langsung memiliki satu kolom teks dan satu view tabel. */
  async create(name: string): Promise<WorkspaceDatabase> {
    const { workspaceId, transactions, databases, views, events } = this.#deps;
    const accepted = acceptDatabaseName(name);
    const propertyId = newId();
    const database = await transactions.run(
      ["databases", "databaseViews"],
      async (tx) => {
        const created = await databases.create(
          {
            workspaceId,
            name: accepted,
            properties: [{ id: propertyId, name: "Nama", type: "text" }],
          },
          tx,
        );
        await views.create(newTableView(workspaceId, created.id, [propertyId]), tx);
        return created;
      },
    );
    events.publish({ type: "database.saved", id: database.id });
    return database;
  }

  async rename(id: ID, name: string): Promise<void> {
    const { transactions, databases, events } = this.#deps;
    const accepted = acceptDatabaseName(name);
    await transactions.run(["databases"], async (tx) => {
      const database = await requireDatabase(this.#deps, id, tx);
      await databases.update({ ...database, name: accepted }, tx);
    });
    events.publish({ type: "database.saved", id });
  }

  /** Menghapus database beserta semua record dan view-nya. */
  async delete(id: ID): Promise<void> {
    const { transactions, databases, records, views, events } = this.#deps;
    const stores = ["databases", "databaseRecords", "databaseViews"] as const;
    await transactions.run(stores, async (tx) => {
      await records.deleteByDatabase(id, tx);
      await views.deleteByDatabase(id, tx);
      await databases.delete(id, tx);
    });
    events.publish({ type: "database.deleted", id });
  }
}
