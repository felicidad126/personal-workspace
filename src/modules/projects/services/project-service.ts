import type { DomainEvent, EventBus } from "@/core/events";
import { NotFoundError } from "@/core/errors";
import type { ID, TransactionRunner } from "@/core/types";
import { applyPatch, type Patch } from "@/core/utilities";
import type { Project } from "../model/project";
import type { ProjectRelations, ProjectRepository } from "../model/project-repository";

type EditableField =
  "name" | "description" | "status" | "color" | "startDate" | "dueDate";

export type ProjectInput = Pick<Project, EditableField>;
export type ProjectChanges = Patch<Pick<Project, EditableField | "archived">>;

export interface ProjectServiceDeps {
  workspaceId: ID;
  transactions: TransactionRunner;
  projects: ProjectRepository;
  relations: ProjectRelations;
  events: EventBus<DomainEvent>;
}

export class ProjectService {
  readonly #deps: ProjectServiceDeps;

  constructor(deps: ProjectServiceDeps) {
    this.#deps = deps;
  }

  get(id: ID): Promise<Project | undefined> {
    return this.#deps.projects.get(id);
  }

  /** Terurut menurut nama, termasuk yang diarsipkan. */
  async list(): Promise<Project[]> {
    const projects = await this.#deps.projects.list();
    return projects.sort((a, b) => a.name.localeCompare(b.name, "id"));
  }

  async create(input: ProjectInput): Promise<Project> {
    const project = await this.#deps.projects.create({
      ...input,
      name: input.name.trim(),
      workspaceId: this.#deps.workspaceId,
      archived: false,
    });
    this.#deps.events.publish({ type: "project.saved", id: project.id });
    return project;
  }

  /** Menerapkan `changes` pada versi terbaru. */
  async update(id: ID, changes: ProjectChanges): Promise<void> {
    const { transactions, projects, events } = this.#deps;
    await transactions.run(["projects"], async (tx) => {
      const project = await projects.get(id, tx);
      if (!project) throw new NotFoundError("projects", id);
      const next = applyPatch(project, changes);
      await projects.update({ ...next, name: next.name.trim() }, tx);
    });
    events.publish({ type: "project.saved", id });
  }

  /** Menghapus project. Task, catatan, dan lampirannya dilepas, bukan dihapus. */
  async delete(id: ID): Promise<void> {
    const { transactions, projects, relations, events } = this.#deps;
    const stores = ["projects", "tasks", "pages", "attachments"] as const;
    const { taskIds, pageIds } = await transactions.run(stores, async (tx) => {
      const detached = {
        taskIds: await relations.detachTasks(id, tx),
        pageIds: await relations.detachPages(id, tx),
      };
      await relations.detachAttachments(id, tx);
      await projects.delete(id, tx);
      return detached;
    });
    events.publish({ type: "project.deleted", id });
    for (const taskId of taskIds) events.publish({ type: "task.saved", id: taskId });
    for (const pageId of pageIds) events.publish({ type: "page.saved", id: pageId });
  }
}
