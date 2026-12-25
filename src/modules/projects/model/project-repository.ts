import type { EntityRepository, ID, Transaction } from "@/core/types";
import type { Project } from "./project";

export type ProjectRepository = EntityRepository<Project>;

/** Data milik modul lain yang menunjuk ke sebuah project. Mengembalikan ID yang dilepas. */
export interface ProjectRelations {
  detachTasks(projectId: ID, tx: Transaction): Promise<ID[]>;
  detachPages(projectId: ID, tx: Transaction): Promise<ID[]>;
  detachAttachments(projectId: ID, tx: Transaction): Promise<ID[]>;
}
