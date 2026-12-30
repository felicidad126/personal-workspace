import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { createStore, today } from "@/core/utilities";
import { isOpen } from "@/modules/tasks";
import { emptyState } from "@/shared/components/empty-state";
import { moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { pageHeader } from "@/shared/components/page-header";
import { segmented } from "@/shared/components/segmented";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import type { Project } from "../model/project";
import { createProject, projectMenuItems } from "./project-actions";
import { colorDot, projectFacts, type ProjectUiDeps } from "./project-ui";

type ProjectsView = "current" | "archived";

interface ProjectsPageState {
  view: ProjectsView;
  /** `undefined` sampai pemuatan pertama selesai. */
  projects: Project[] | undefined;
  /** Jumlah tugas yang belum selesai menurut ID project. */
  openTasks: ReadonlyMap<ID, number>;
}

const VIEWS: readonly { value: ProjectsView; label: string }[] = [
  { value: "current", label: "Berjalan" },
  { value: "archived", label: "Arsip" },
];

const EMPTY_VIEWS: Record<ProjectsView, { title: string; description: string }> = {
  current: {
    title: "Belum ada proyek",
    description: "Proyek mengumpulkan tugas dan catatan untuk satu tujuan.",
  },
  archived: {
    title: "Arsip kosong",
    description: "Proyek yang diarsipkan tersimpan di sini dan dapat dipulihkan.",
  },
};

export function mountProjectsPage(
  root: HTMLElement,
  deps: ProjectUiDeps,
  openProject: (id: ID) => void,
): Unmount {
  const { projects, taskUi, events, onError } = deps;
  const store = createStore<ProjectsPageState>({
    view: "current",
    projects: undefined,
    openTasks: new Map(),
  });

  const load = async () => {
    const [list, tasks] = await Promise.all([projects.list(), taskUi.tasks.list()]);
    const openTasks = new Map<ID, number>();
    for (const task of tasks) {
      // Subtugas dihitung sebagai bagian dari induknya.
      if (!task.projectId || task.parentTaskId || !isOpen(task)) continue;
      openTasks.set(task.projectId, (openTasks.get(task.projectId) ?? 0) + 1);
    }
    store.set({ projects: list, openTasks });
  };

  const create = () => {
    createProject(projects)
      .then((id) => {
        if (id) openProject(id);
      })
      .catch(onError);
  };

  const listItem = (project: Project, openCount: number): TemplateResult => html`
    <li class="note-item">
      ${colorDot(project.color)}
      <div class="note-summary">
        <a href="#/projects/${project.id}">${project.name}</a>
        ${
          project.description
            ? html`<p class="note-excerpt">${project.description}</p>`
            : nothing
        }
        <p class="note-meta">
          ${projectFacts(project, today())}
          <span
            >${openCount > 0 ? `${openCount} tugas terbuka` : "Tidak ada tugas terbuka"}</span
          >
        </p>
      </div>
      ${menuButton({
        id: `project-menu-${project.id}`,
        className: "icon-button",
        content: html`
          ${moreIcon}<span class="visually-hidden">Tindakan untuk ${project.name}</span>
        `,
        items: projectMenuItems(project, projects, { onError }),
      })}
    </li>
  `;

  const results = ({ projects: all, view, openTasks }: ProjectsPageState) => {
    if (!all) return nothing;
    const visible = all.filter(({ archived }) => archived === (view === "archived"));
    if (visible.length === 0) return emptyState(EMPTY_VIEWS[view]);
    return html`
      <ul class="note-list card">
        ${repeat(
          visible,
          ({ id }) => id,
          (project) => listItem(project, openTasks.get(project.id) ?? 0),
        )}
      </ul>
    `;
  };

  const unmount = mountView(
    root,
    store,
    (state) => html`
      <div class="page page-wide">
        ${pageHeader("Proyek")}
        <button class="button" data-variant="primary" type="button" @click=${create}>
          Proyek baru
        </button>
        <div class="filters">
          ${segmented({
            label: "Tampilan",
            options: VIEWS,
            value: state.view,
            onChange: (view) => {
              store.set({ view });
            },
          })}
        </div>
        ${results(state)}
      </div>
    `,
  );
  const stopLoading = keepLoaded(
    events,
    ["project.saved", "project.deleted", "task.saved", "task.deleted"],
    load,
    onError,
  );
  return () => {
    stopLoading();
    unmount();
  };
}
