import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { createStore, today } from "@/core/utilities";
import { titleOf, type NoteService } from "@/modules/notes";
import { mountTaskList } from "@/modules/tasks";
import { backIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { formatDateTime } from "@/shared/format";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import type { Project } from "../model/project";
import { projectMenuItems } from "./project-actions";
import { colorDot, projectFacts, type ProjectUiDeps } from "./project-ui";

type Note = Awaited<ReturnType<NoteService["listByProject"]>>[number];

interface ProjectPageState {
  phase: "loading" | "ready" | "missing";
  project: Project | undefined;
  notes: Note[];
}

const HEADINGS: Record<ProjectPageState["phase"], string> = {
  loading: "Memuat proyek",
  ready: "",
  missing: "Proyek tidak ditemukan",
};

export function mountProjectPage(
  root: HTMLElement,
  id: ID,
  deps: ProjectUiDeps & {
    openList: () => void;
    onTitleChange: (title: string) => void;
  },
): Unmount {
  const { projects, notes, sessions, taskUi, events, openNote, openList, onError } = deps;
  const store = createStore<ProjectPageState>({
    phase: "loading",
    project: undefined,
    notes: [],
  });
  // Dibuat di luar template karena daftar tugas mengatur isinya sendiri.
  const tasksHost = document.createElement("div");
  tasksHost.className = "task-section";
  let unmountTasks: Unmount | undefined;

  const load = async () => {
    const [project, linked] = await Promise.all([
      projects.get(id),
      notes.listByProject(id),
    ]);
    deps.onTitleChange(project?.name ?? HEADINGS.missing);
    store.set({ phase: project ? "ready" : "missing", project, notes: linked });
  };

  const run = (action: () => Promise<unknown>) => () => {
    action().catch(onError);
  };
  const createNote = run(async () => {
    openNote((await notes.create({ projectId: id })).id);
  });
  const linkNote = run(async () => {
    const pageId = await taskUi.links.pickNote();
    if (pageId) await sessions.update(pageId, { projectId: id });
  });

  const noteItem = (note: Note): TemplateResult => html`
    <li class="note-item">
      <div class="note-summary">
        <a href="#/notes/${note.id}">${titleOf(note)}</a>
        <p class="note-meta">
          ${note.archived ? html`<span>Diarsipkan</span>` : nothing}
          <span>Diubah ${formatDateTime(note.updatedAt)}</span>
        </p>
      </div>
      ${menuButton({
        id: `project-note-menu-${note.id}`,
        className: "icon-button",
        content: html`
          ${moreIcon}<span class="visually-hidden">Tindakan untuk ${titleOf(note)}</span>
        `,
        items: [
          {
            label: "Keluarkan dari proyek",
            onSelect: run(() => sessions.update(note.id, { projectId: undefined })),
          },
        ],
      })}
    </li>
  `;

  // `h1`-nya satu elemen di semua keadaan, karena router memfokuskannya sebelum data tiba.
  const header = ({ phase, project }: ProjectPageState): TemplateResult => html`
    <header class="page-header">
      <h1
        class=${phase === "loading" ? "visually-hidden" : "project-title"}
        tabindex="-1"
      >
        ${project ? html`${colorDot(project.color)} ${project.name}` : HEADINGS[phase]}
      </h1>
      ${phase === "missing" ? html`<p>Proyek ini mungkin sudah dihapus.</p>` : nothing}
      ${project ? projectInfo(project) : nothing}
    </header>
  `;

  const sections = (linked: Note[]): TemplateResult => html`
    <section class="section" aria-labelledby="project-tasks">
      <h2 id="project-tasks">Tugas</h2>
      ${tasksHost}
    </section>
    <section class="section" aria-labelledby="project-notes">
      <h2 id="project-notes">Catatan</h2>
      <div class="button-row">
        <button class="button" type="button" @click=${createNote}>Catatan baru</button>
        <button class="button" type="button" @click=${linkNote}>
          Masukkan catatan yang ada…
        </button>
      </div>
      ${
        linked.length > 0
          ? html`
              <ul class="note-list">
                ${repeat(linked, (note) => note.id, noteItem)}
              </ul>
            `
          : html`<p class="field-hint">Belum ada catatan di proyek ini.</p>`
      }
    </section>
  `;

  const unmount = mountView(
    root,
    store,
    (state) => html`
      <div class="page page-wide">
        <div class="note-bar">
          <a class="back-link" href="#/projects">${backIcon} Semua proyek</a>
          ${
            state.project
              ? html`
                  <div class="bar-end">
                    ${menuButton({
                      id: "project-menu",
                      className: "icon-button",
                      content: html`
                        ${moreIcon}
                        <span class="visually-hidden">Tindakan untuk proyek ini</span>
                      `,
                      items: projectMenuItems(state.project, projects, {
                        onError,
                        onDeleted: openList,
                      }),
                    })}
                  </div>
                `
              : nothing
          }
        </div>
        ${header(state)} ${state.project ? sections(state.notes) : nothing}
      </div>
    `,
  );
  const stopLoading = keepLoaded(
    events,
    ["project.saved", "project.deleted", "page.saved", "page.deleted"],
    async () => {
      await load();
      if (store.get().project) {
        unmountTasks ??= mountTaskList(tasksHost, taskUi, {
          scope: { projectId: id },
          isGrouped: true,
          addLabel: "Tambah tugas",
          defaults: () => ({ projectId: id }),
        });
      }
    },
    onError,
  );

  return () => {
    stopLoading();
    unmountTasks?.();
    unmount();
  };
}

const projectInfo = (project: Project): TemplateResult => html`
  <p class="note-meta">
    ${project.archived ? html`<strong>Diarsipkan</strong>` : nothing}
    ${projectFacts(project, today())}
  </p>
  ${
    project.description
      ? html`<p class="project-description">${project.description}</p>`
      : nothing
  }
`;
