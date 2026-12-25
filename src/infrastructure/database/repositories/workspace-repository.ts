import type { Transaction } from "@/core/types";
import { newId, systemClock, type Clock } from "@/core/utilities";
import {
  workspaceSchema,
  type Workspace,
  type WorkspaceRepository,
} from "@/modules/settings/model/workspace";
import type { Database } from "../db";
import { withStore, type IdbTransaction } from "../transaction";

const STORE = "workspaces";

export class IdbWorkspaceRepository implements WorkspaceRepository {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock = systemClock) {
    this.#db = db;
    this.#clock = clock;
  }

  list(tx?: Transaction): Promise<Workspace[]> {
    return withStore(this.#db, STORE, "readonly", tx, async (active) =>
      workspaceSchema.array().parse(await active.objectStore(STORE).getAll()),
    );
  }

  create({ name }: Pick<Workspace, "name">, tx?: Transaction): Promise<Workspace> {
    return withStore(this.#db, STORE, "readwrite", tx, async (active) => {
      const now = this.#clock();
      const workspace = workspaceSchema.parse({
        id: newId(),
        name,
        createdAt: now,
        updatedAt: now,
      });
      await (active as IdbTransaction<"readwrite">).objectStore(STORE).add(workspace);
      return workspace;
    });
  }
}
