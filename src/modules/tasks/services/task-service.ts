import type { DomainEvent, EventBus } from "@/core/events";
import { NotFoundError, ValidationError } from "@/core/errors";
import type { ID, Transaction, TransactionRunner } from "@/core/types";
import { applyPatch, systemClock, type Clock, type Patch } from "@/core/utilities";
import { withStatus, type Task } from "../model/task";
import type { TaskReferences, TaskRepository } from "../model/task-repository";

export type NewTask = Pick<Task, "title"> &
  Partial<Pick<Task, "priority" | "dueDate" | "projectId" | "pageId" | "parentTaskId">>;

export type TaskChanges = Patch<
  Pick<
    Task,
    "title" | "description" | "status" | "priority" | "projectId" | "pageId" | "dueDate"
  >
>;

/** Bagian dari semua task. Subtask selalu ikut bersama parent-nya. */
export type TaskScope = { projectId: ID } | { pageId: ID } | { parentTaskId: ID };

export interface TaskServiceDeps {
  workspaceId: ID;
  transactions: TransactionRunner;
  tasks: TaskRepository;
  references: TaskReferences;
  events: EventBus<DomainEvent>;
  clock?: Clock;
}

const STORES = ["tasks", "projects", "pages"] as const;

export class TaskService {
  readonly #deps: TaskServiceDeps;
  readonly #clock: Clock;

  constructor(deps: TaskServiceDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  get(id: ID): Promise<Task | undefined> {
    return this.#deps.tasks.get(id);
  }

  /** Semua task, atau sebagian menurut `scope`, sesuai urutan yang diatur pengguna. */
  async list(scope?: TaskScope): Promise<Task[]> {
    const tasks = await this.#read(scope);
    return tasks.sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
  }

  /** Task baru berada di urutan terakhir. Subtask mengikuti project parent-nya. */
  async create(input: NewTask): Promise<Task> {
    const { transactions, tasks, workspaceId } = this.#deps;
    const task = await transactions.run(STORES, async (tx) => {
      await this.#assertReferences(input, tx);
      const fields: NewTask = { ...input, title: input.title.trim() };
      if (input.parentTaskId) {
        const parent = await this.#require(input.parentTaskId, tx);
        if (parent.parentTaskId) {
          throw new ValidationError("Subtask tidak boleh memiliki subtask");
        }
        delete fields.projectId;
        if (parent.projectId) fields.projectId = parent.projectId;
      }
      return tasks.create(
        {
          priority: "medium",
          ...fields,
          workspaceId,
          status: "todo",
          position: this.#clock(),
        },
        tx,
      );
    });
    this.#publishSaved(task.id);
    return task;
  }

  /**
   * Menerapkan `changes` pada versi terbaru, sehingga dua tab yang mengubah field berbeda
   * tidak saling menimpa. Perubahan project diteruskan ke semua subtask.
   */
  async update(id: ID, changes: TaskChanges): Promise<void> {
    const { transactions, tasks } = this.#deps;
    const changed = await transactions.run(STORES, async (tx) => {
      const current = await this.#require(id, tx);
      await this.#assertReferences(changes, tx);

      const { status, ...fields } = changes;
      if (fields.title !== undefined) fields.title = fields.title.trim();
      const patched = applyPatch(current, fields);
      const movesProject = patched.projectId !== current.projectId;
      if (movesProject && current.parentTaskId) {
        throw new ValidationError("Subtask mengikuti project parent-nya");
      }
      await tasks.update(
        status ? withStatus(patched, status, this.#clock()) : patched,
        tx,
      );
      if (!movesProject) return [id];

      const { projectId } = patched;
      const subtasks = await tasks.listSubtasks(id, tx);
      for (const subtask of subtasks) {
        await tasks.update(applyPatch(subtask, { projectId }), tx);
      }
      return [id, ...subtasks.map((subtask) => subtask.id)];
    });
    changed.forEach((changedId) => {
      this.#publishSaved(changedId);
    });
  }

  /** Menukar urutan dua task. */
  async swap(firstId: ID, secondId: ID): Promise<void> {
    const { transactions, tasks } = this.#deps;
    await transactions.run(["tasks"], async (tx) => {
      const first = await this.#require(firstId, tx);
      const second = await this.#require(secondId, tx);
      await tasks.update({ ...first, position: second.position }, tx);
      await tasks.update({ ...second, position: first.position }, tx);
    });
    this.#publishSaved(firstId);
    this.#publishSaved(secondId);
  }

  /** Menghapus task beserta semua subtask-nya. */
  async delete(id: ID): Promise<void> {
    const { transactions, tasks, events } = this.#deps;
    const deleted = await transactions.run(["tasks"], async (tx) => {
      const ids = [id, ...(await tasks.listSubtasks(id, tx)).map((task) => task.id)];
      for (const taskId of ids) await tasks.delete(taskId, tx);
      return ids;
    });
    for (const taskId of deleted) events.publish({ type: "task.deleted", id: taskId });
  }

  async #read(scope: TaskScope | undefined): Promise<Task[]> {
    const { tasks } = this.#deps;
    if (!scope) return tasks.list();
    if ("projectId" in scope) return tasks.listByProject(scope.projectId);
    if ("parentTaskId" in scope) return tasks.listSubtasks(scope.parentTaskId);

    // Subtask tidak harus menunjuk ke catatan yang sama dengan parent-nya.
    const linked = await tasks.listByPage(scope.pageId);
    const subtasks = await Promise.all(linked.map(({ id }) => tasks.listSubtasks(id)));
    const unique = new Map(
      [...linked, ...subtasks.flat()].map((task) => [task.id, task]),
    );
    return [...unique.values()];
  }

  async #require(id: ID, tx: Transaction): Promise<Task> {
    const task = await this.#deps.tasks.get(id, tx);
    if (!task) throw new NotFoundError("tasks", id);
    return task;
  }

  /** Tujuan tautan bisa saja baru dihapus di tab lain. */
  async #assertReferences(
    { projectId, pageId }: Pick<TaskChanges, "projectId" | "pageId">,
    tx: Transaction,
  ): Promise<void> {
    const { references } = this.#deps;
    if (projectId && !(await references.exists("projects", projectId, tx))) {
      throw new NotFoundError("projects", projectId);
    }
    if (pageId && !(await references.exists("pages", pageId, tx))) {
      throw new NotFoundError("pages", pageId);
    }
  }

  #publishSaved(id: ID): void {
    this.#deps.events.publish({ type: "task.saved", id });
  }
}
