import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { titleOf } from "@/modules/notes";
import { taskRow, type Task, type TaskRowActions } from "@/modules/tasks";
import { emptyState } from "@/shared/components/empty-state";
import { formatDate, formatDateTime } from "@/shared/format";
import type { ActiveProject, DashboardData } from "../services/dashboard-service";

/** Awalan `id` baris tugas. Sebuah tugas hanya tampil di satu kelompok. */
export const TASK_PREFIX = "dashboard";

const MAX_ROWS = 8;

export function dashboardSections(
  data: DashboardData,
  actions: TaskRowActions,
): TemplateResult {
  if (data.isEmpty) {
    return emptyState({
      title: "Belum ada yang dirangkum",
      description:
        "Tulis tugas atau catatan pertama di atas. Tugas yang punya tenggat, proyek aktif, dan catatan terbaru akan tampil di sini.",
    });
  }

  const { agenda, otherOpenTasks, projects, notes, today } = data;
  const taskSection = (id: string, title: string, tasks: Task[], emptyText: string) =>
    section({
      id,
      title,
      emptyText,
      items: tasks,
      listClass: "task-list",
      row: (task) => agendaRow(task, data, actions),
      seeAll: { href: "#/tasks", label: "Lihat semua di Tugas" },
    });

  return html`
    <ul class="stat-list" aria-label="Ringkasan tugas">
      ${stat("Terlambat", agenda.overdue.length, agenda.overdue.length > 0)}
      ${stat("Hari ini", agenda.today.length)}
      ${stat("7 hari ke depan", agenda.upcoming.length)}
      ${stat("Tugas lain", otherOpenTasks)}
    </ul>
    <div class="dashboard-columns">
      <div class="card">
        ${
          agenda.overdue.length > 0
            ? taskSection("dashboard-overdue", "Terlambat", agenda.overdue, "")
            : nothing
        }
        ${taskSection(
          "dashboard-today",
          "Hari ini",
          agenda.today,
          "Tidak ada tugas yang jatuh tempo hari ini.",
        )}
        ${taskSection(
          "dashboard-upcoming",
          "7 hari ke depan",
          agenda.upcoming,
          "Tidak ada tenggat dalam 7 hari ke depan.",
        )}
        ${
          otherOpenTasks > 0
            ? html`
                <p class="card-note">
                  <a href="#/tasks">
                    ${otherOpenTasks} tugas lain belum selesai, tanpa tenggat dalam 7 hari
                  </a>
                </p>
              `
            : nothing
        }
      </div>
      <div class="dashboard-column">
        ${section({
          id: "dashboard-projects",
          title: "Proyek aktif",
          items: projects.map((entry) => ({ ...entry, id: entry.project.id })),
          emptyText: "Belum ada proyek aktif.",
          listClass: "note-list",
          row: (entry) => projectRow(entry, today),
          seeAll: { href: "#/projects", label: "Lihat semua di Proyek" },
          isCard: true,
        })}
        ${section({
          id: "dashboard-notes",
          title: "Catatan terbaru",
          items: notes,
          emptyText: "Belum ada catatan.",
          listClass: "note-list",
          row: noteRow,
          isCard: true,
        })}
      </div>
    </div>
  `;
}

interface SectionProps<T> {
  id: string;
  title: string;
  items: readonly T[];
  /** Satu kalimat bila `items` kosong. */
  emptyText: string;
  listClass: string;
  row: (item: T) => TemplateResult;
  /** Tempat melihat sisanya, bila `items` bisa lebih panjang dari yang ditampilkan. */
  seeAll?: { href: string; label: string };
  /** Berdiri sendiri sebagai kartu, bukan bagian dari kartu yang lebih besar. */
  isCard?: boolean;
}

/** Angka ringkas di atas rinciannya. `isAlert` menandai yang perlu segera ditangani. */
const stat = (label: string, value: number, isAlert = false): TemplateResult => html`
  <li>
    <a class="stat card" href="#/tasks" ?data-alert=${isAlert}>
      <span class="stat-label">${label}</span>
      <span class="stat-value">${value}</span>
    </a>
  </li>
`;

function section<T extends { id: ID }>(props: SectionProps<T>): TemplateResult {
  const { id, title, items, emptyText, listClass, row, seeAll, isCard = false } = props;
  const hidden = items.length - MAX_ROWS;
  return html`
    <section class=${isCard ? "card card-section" : "card-section"} aria-labelledby=${id}>
      <div class="card-header">
        <h2 id=${id}>${title}</h2>
        ${items.length > 0 ? html`<span class="count">${items.length}</span>` : nothing}
      </div>
      ${
        items.length > 0
          ? html`
              <ul class=${listClass}>
                ${repeat(items.slice(0, MAX_ROWS), (item) => item.id, row)}
              </ul>
            `
          : html`<p class="card-note">${emptyText}</p>`
      }
      ${
        seeAll && hidden > 0
          ? html`
              <p class="card-note">
                <a href=${seeAll.href}>${seeAll.label} (${items.length})</a>
              </p>
            `
          : nothing
      }
    </section>
  `;
}

const agendaRow = (
  task: Task,
  { today, projectNames, taskTitles }: DashboardData,
  actions: TaskRowActions,
): TemplateResult =>
  taskRow({
    task,
    prefix: TASK_PREFIX,
    today,
    projectName: task.projectId && projectNames.get(task.projectId),
    parentTitle: task.parentTaskId && taskTitles.get(task.parentTaskId),
    showStatus: true,
    showNoteLink: true,
    showDueDate: task.dueDate !== today,
    actions,
  });

const projectRow = (
  { project, openTasks, totalTasks }: ActiveProject,
  today: number,
): TemplateResult => {
  const { id, name, color, dueDate } = project;
  const overdue = dueDate !== undefined && dueDate < today;
  return html`
    <li class="note-item">
      <span class="color-dot" data-color=${color ?? nothing}></span>
      <div class="note-summary">
        <a href="#/projects/${id}">${name}</a>
        ${
          totalTasks > 0
            ? html`<progress
                class="meter"
                aria-hidden="true"
                max=${totalTasks}
                value=${totalTasks - openTasks}
              ></progress>`
            : nothing
        }
        <p class="note-meta">
          <span>${describeProgress(openTasks, totalTasks)}</span>
          ${
            dueDate === undefined
              ? nothing
              : html`
                  <span ?data-overdue=${overdue}>
                    ${overdue ? "Terlambat, tenggat" : "Tenggat"}
                    ${formatDate(dueDate, today)}
                  </span>
                `
          }
        </p>
      </div>
    </li>
  `;
};

export function describeProgress(open: number, total: number): string {
  if (total === 0) return "Belum ada tugas";
  if (open === 0) return `Semua tugas selesai (${total})`;
  return `${open} dari ${total} tugas belum selesai`;
}

const noteRow = (note: DashboardData["notes"][number]): TemplateResult => html`
  <li class="note-item">
    <div class="note-summary">
      <a href="#/notes/${note.id}">${titleOf(note)}</a>
      <p class="note-meta"><span>Diubah ${formatDateTime(note.updatedAt)}</span></p>
    </div>
  </li>
`;
