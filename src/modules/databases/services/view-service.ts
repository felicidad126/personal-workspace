import { NotFoundError } from "@/core/errors";
import type { ID, Transaction } from "@/core/types";
import { newTableView, type DatabaseView } from "../model/database-view";
import { cleanConfig, type ViewConfig } from "../model/view-config";
import { requireDatabase, type DatabaseDeps } from "./database-deps";

const STORES = ["databases", "databaseViews"] as const;

export class ViewService {
  readonly #deps: DatabaseDeps;

  constructor(deps: DatabaseDeps) {
    this.#deps = deps;
  }

  /** View tabel sebuah database; dibuat ulang bila hilang atau tidak dapat dibaca. */
  async getTable(databaseId: ID): Promise<DatabaseView> {
    const { workspaceId, transactions, views } = this.#deps;
    const existing = await this.#findTable(databaseId);
    if (existing) return existing;
    return transactions.run(STORES, async (tx) => {
      // Tab lain bisa membuatnya lebih dulu.
      const created = await this.#findTable(databaseId, tx);
      if (created) return created;
      const { properties } = await requireDatabase(this.#deps, databaseId, tx);
      const propertyIds = properties.map(({ id }) => id);
      return views.create(newTableView(workspaceId, databaseId, propertyIds), tx);
    });
  }

  /** Menerapkan `changes` pada versi terbaru dan membuang rujukan yang sudah tidak berlaku. */
  async update(id: ID, changes: Partial<ViewConfig>): Promise<void> {
    const { transactions, views, events } = this.#deps;
    await transactions.run(STORES, async (tx) => {
      const view = await views.get(id, tx);
      if (!view) throw new NotFoundError("databaseViews", id);
      const { properties } = await requireDatabase(this.#deps, view.databaseId, tx);
      await views.update(cleanConfig({ ...view, ...changes }, properties), tx);
    });
    events.publish({ type: "view.saved", id });
  }

  async #findTable(databaseId: ID, tx?: Transaction): Promise<DatabaseView | undefined> {
    const views = await this.#deps.views.listByDatabase(databaseId, tx);
    return views
      .filter(({ type }) => type === "table")
      .sort((a, b) => a.createdAt - b.createdAt)[0];
  }
}
