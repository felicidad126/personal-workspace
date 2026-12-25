import type { ID } from "@/core/types";
import type { NoteService } from "@/modules/notes";
import type { ProjectService } from "@/modules/projects";
import {
  buildAgenda,
  isOpen,
  type Agenda,
  type Task,
  type TaskService,
} from "@/modules/tasks";

type Project = Awaited<ReturnType<ProjectService["list"]>>[number];
type Note = Awaited<ReturnType<NoteService["listRecent"]>>[number];

export interface ActiveProject {
  project: Project;
  openTasks: number;
  /** Tanpa subtask dan tugas yang dibatalkan. */
  totalTasks: number;
}

export interface DashboardData {
  /** Tanggal yang dipakai mengelompokkan `agenda`. */
  today: number;
  agenda: Agenda;
  /** Tugas terbuka yang tidak tampil di `agenda`: tanpa tenggat atau masih jauh. Tanpa subtask. */
  otherOpenTasks: number;
  projects: ActiveProject[];
  notes: Note[];
  projectNames: ReadonlyMap<ID, string>;
  taskTitles: ReadonlyMap<ID, string>;
  /** Belum ada tugas, project, maupun catatan yang dapat dirangkum. */
  isEmpty: boolean;
}

interface DashboardServiceDeps {
  tasks: Pick<TaskService, "list">;
  projects: Pick<ProjectService, "list">;
  notes: Pick<NoteService, "listRecent">;
}

const RECENT_NOTES = 5;

/** Merangkum data modul lain. Tidak menyimpan salinan, jadi tidak pernah usang. */
export class DashboardService {
  readonly #deps: DashboardServiceDeps;

  constructor(deps: DashboardServiceDeps) {
    this.#deps = deps;
  }

  async load(today: number): Promise<DashboardData> {
    const [tasks, projects, notes] = await Promise.all([
      this.#deps.tasks.list(),
      this.#deps.projects.list(),
      this.#deps.notes.listRecent(RECENT_NOTES),
    ]);
    const agenda = buildAgenda(tasks, today);
    const listed = new Set(Object.values(agenda).flat());
    return {
      today,
      agenda,
      otherOpenTasks: tasks.filter(
        (task) => isOpen(task) && !task.parentTaskId && !listed.has(task),
      ).length,
      projects: activeProjects(projects, tasks),
      notes,
      projectNames: new Map(projects.map(({ id, name }) => [id, name])),
      taskTitles: new Map(tasks.map(({ id, title }) => [id, title])),
      isEmpty: tasks.length + projects.length + notes.length === 0,
    };
  }
}

/** Tenggat terdekat lebih dulu; yang tanpa tenggat di akhir, tetap terurut menurut nama. */
function activeProjects(
  projects: readonly Project[],
  tasks: readonly Task[],
): ActiveProject[] {
  const active = new Map<ID, ActiveProject>();
  for (const project of projects) {
    if (project.status !== "active" || project.archived) continue;
    active.set(project.id, { project, openTasks: 0, totalTasks: 0 });
  }
  for (const task of tasks) {
    const entry = task.projectId && active.get(task.projectId);
    if (!entry || task.parentTaskId || task.status === "cancelled") continue;
    entry.totalTasks += 1;
    if (isOpen(task)) entry.openTasks += 1;
  }
  return [...active.values()].sort((a, b) => dueOrder(a) - dueOrder(b));
}

const dueOrder = ({ project }: ActiveProject): number =>
  project.dueDate ?? Number.MAX_SAFE_INTEGER;
