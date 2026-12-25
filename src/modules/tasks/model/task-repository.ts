import type { EntityRepository, ID, Transaction } from "@/core/types";
import type { Task } from "./task";

export interface TaskRepository extends EntityRepository<Task> {
  listByProject(projectId: ID, tx?: Transaction): Promise<Task[]>;
  listByPage(pageId: ID, tx?: Transaction): Promise<Task[]>;
  listSubtasks(parentTaskId: ID, tx?: Transaction): Promise<Task[]>;
}

/** Data milik modul lain yang ditunjuk sebuah task. */
export interface TaskReferences {
  exists(store: "projects" | "pages", id: ID, tx: Transaction): Promise<boolean>;
}
