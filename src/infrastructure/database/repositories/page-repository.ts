import type { ValidationError } from "@/core/errors";
import type { ID, Transaction } from "@/core/types";
import type { Page } from "@/modules/notes/model/page";
import type {
  PageRelations,
  PageRepository,
} from "@/modules/notes/model/page-repository";
import type { Database } from "../db";
import { withStore, type IdbTransaction } from "../transaction";
import { IdbEntityRepository } from "./entity-repository";

export class IdbPageRepository
  extends IdbEntityRepository<"pages">
  implements PageRepository
{
  async listStrict(): Promise<Page[]> {
    const invalid: ValidationError[] = [];
    const pages = await this.list(undefined, (error) => {
      invalid.push(error);
    });
    if (invalid[0]) throw invalid[0];
    return pages;
  }

  listByProject(projectId: ID): Promise<Page[]> {
    return this.listByIndex("byProject", projectId);
  }

  listRecent(limit: number): Promise<Page[]> {
    return this.listLatest("byUpdatedAt", limit, ({ archived }) => !archived);
  }
}

export class IdbPageRelations implements PageRelations {
  readonly #tasks: IdbEntityRepository<"tasks">;
  readonly #attachments: IdbEntityRepository<"attachments">;
  readonly #db: Database;

  constructor(
    db: Database,
    tasks: IdbEntityRepository<"tasks">,
    attachments: IdbEntityRepository<"attachments">,
  ) {
    this.#db = db;
    this.#tasks = tasks;
    this.#attachments = attachments;
  }

  detachTasks(pageId: ID, tx: Transaction): Promise<ID[]> {
    return this.#tasks.clearReference("byPage", "pageId", pageId, tx);
  }

  detachAttachments(pageId: ID, tx: Transaction): Promise<ID[]> {
    return this.#attachments.clearReference("byPage", "pageId", pageId, tx);
  }

  deleteRevisions(pageId: ID, tx: Transaction): Promise<void> {
    return withStore(this.#db, "revisions", "readwrite", tx, async (active) => {
      const store = (active as IdbTransaction<"readwrite">).objectStore("revisions");
      const range = IDBKeyRange.bound([pageId], [pageId, []]);
      for (const key of await store.index("byPageCreatedAt").getAllKeys(range)) {
        await store.delete(key);
      }
    });
  }
}
