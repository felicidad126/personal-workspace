import { html, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import { createStore, type Store } from "@/core/utilities";
import { select } from "@/shared/components/select";
import type { TaskNode, TaskPriority } from "../model/task";
import { PRIORITIES, projectOptions, type ProjectOption } from "./task-ui";

export interface TaskFilter {
  /** ID project, `NO_PROJECT`, atau kosong untuk semua. */
  project: ID;
  priority: TaskPriority | "";
}

export const NO_PROJECT = "none";
export const NO_FILTER: TaskFilter = { project: "", priority: "" };

/** Dibuat sekali agar pilihan pengguna bertahan saat berpindah halaman. */
export const createTaskFilter = (): Store<TaskFilter> => createStore(NO_FILTER);

/** Cocok bila parent atau salah satu subtask-nya cocok, agar subtask tidak tersembunyi. */
export const filterTasks = (
  nodes: readonly TaskNode[],
  { project, priority }: TaskFilter,
): TaskNode[] =>
  nodes.filter(
    ({ task, subtasks }) =>
      (!project || (task.projectId ?? NO_PROJECT) === project) &&
      (!priority || [task, ...subtasks].some((item) => item.priority === priority)),
  );

export const taskFilterControls = (
  filter: Store<TaskFilter>,
  projects: readonly ProjectOption[],
): TemplateResult => {
  const { project, priority } = filter.get();
  return html`
    <search class="filters">
      ${select({
        label: "Project",
        options: [
          { value: "", label: "Semua project" },
          { value: NO_PROJECT, label: "Tanpa project" },
          ...projectOptions(projects, project),
        ],
        value: project,
        onChange: (next) => {
          filter.set({ project: next });
        },
      })}
      ${select({
        label: "Prioritas",
        options: [{ value: "", label: "Semua prioritas" }, ...PRIORITIES],
        value: priority,
        onChange: (next) => {
          filter.set({ priority: next });
        },
      })}
    </search>
  `;
};
