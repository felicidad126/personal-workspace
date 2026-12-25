import type { ID, Transaction } from "@/core/types";
import type { ProjectRelations } from "@/modules/projects/model/project-repository";
import type { IdbEntityRepository } from "./entity-repository";

interface RelatedRepositories {
  tasks: IdbEntityRepository<"tasks">;
  pages: IdbEntityRepository<"pages">;
  attachments: IdbEntityRepository<"attachments">;
}

export class IdbProjectRelations implements ProjectRelations {
  readonly #related: RelatedRepositories;

  constructor(related: RelatedRepositories) {
    this.#related = related;
  }

  detachTasks(projectId: ID, tx: Transaction): Promise<ID[]> {
    return this.#related.tasks.clearReference("byProject", "projectId", projectId, tx);
  }

  detachPages(projectId: ID, tx: Transaction): Promise<ID[]> {
    return this.#related.pages.clearReference("byProject", "projectId", projectId, tx);
  }

  detachAttachments(projectId: ID, tx: Transaction): Promise<ID[]> {
    const { attachments } = this.#related;
    return attachments.clearReference("byProject", "projectId", projectId, tx);
  }
}
