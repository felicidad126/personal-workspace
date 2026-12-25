import type { ID, Transaction } from "@/core/types";
import type { Task } from "@/modules/tasks/model/task";
import type {
  TaskReferences,
  TaskRepository,
} from "@/modules/tasks/model/task-repository";
import type { IdbTransaction } from "../transaction";
import { IdbEntityRepository } from "./entity-repository";

export class IdbTaskRepository
  extends IdbEntityRepository<"tasks">
  implements TaskRepository
{
  listByProject(projectId: ID, tx?: Transaction): Promise<Task[]> {
    return this.listByIndex("byProject", projectId, tx);
  }

  listByPage(pageId: ID, tx?: Transaction): Promise<Task[]> {
    return this.listByIndex("byPage", pageId, tx);
  }

  listSubtasks(parentTaskId: ID, tx?: Transaction): Promise<Task[]> {
    return this.listByIndex("byParent", parentTaskId, tx);
  }
}

export const idbTaskReferences: TaskReferences = {
  async exists(store, id, tx) {
    const active = tx as unknown as IdbTransaction;
    return (await active.objectStore(store).getKey(id)) !== undefined;
  },
};
