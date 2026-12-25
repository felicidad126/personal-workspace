import { html, nothing, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";
import type { ID } from "@/core/types";
import { toSingleLine } from "@/core/utilities";
import { detailIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { formatDate } from "@/shared/format";
import { isOpen, isOverdue, type Task, type TaskStatus } from "../model/task";
import type { TaskChanges } from "../services/task-service";
import { PRIORITIES, STATUSES } from "./task-ui";

export interface TaskRowActions {
  update: (task: Task, changes: TaskChanges) => void;
  swap: (id: ID, otherId: ID) => void;
  openDetail: (id: ID) => void;
  remove: (task: Task) => void;
}

interface TaskRowProps {
  task: Task;
  /** Awalan `id` elemen; berbeda untuk setiap daftar yang tampil bersamaan. */
  prefix: string;
  today: number;
  /** Tidak diisi bila project-nya sudah jelas dari halamannya. */
  projectName: string | undefined;
  showNoteLink: boolean;
  /** Tidak perlu bila barisnya sudah dikelompokkan menurut status. */
  showStatus: boolean;
  /** Tidak perlu bila barisnya sudah dikelompokkan menurut tenggat yang sama. */
  showDueDate: boolean;
  /** Tugas tepat sebelum dan sesudahnya. Tidak diisi bila urutannya tidak dapat diubah. */
  order?: { previousId: ID | undefined; nextId: ID | undefined };
  /** Judul tugas induk, bila subtask tampil terpisah dari induknya. */
  parentTitle?: string | undefined;
  /** Baris subtask yang sudah di-render. */
  subtasks?: TemplateResult | typeof nothing;
  /** Misalnya "1 dari 3 subtugas selesai". */
  progress?: string | undefined;
  actions: TaskRowActions;
}

export const taskRow = (props: TaskRowProps): TemplateResult => {
  const { task, prefix, order, subtasks, actions } = props;
  const { id, title, status } = task;
  const isDone = status === "done";

  const setStatus = (next: TaskStatus) => {
    actions.update(task, { status: next });
  };
  const moveItem = (label: string, otherId: ID | undefined) => ({
    label,
    disabled: !otherId,
    onSelect: () => {
      if (otherId) actions.swap(id, otherId);
    },
  });

  return html`
    <li class="task" data-status=${status}>
      <div class="task-row">
        <label class="task-check">
          <input
            id="${prefix}-check-${id}"
            class="task-checkbox"
            type="checkbox"
            .checked=${live(isDone)}
            @change=${({ currentTarget }: Event) => {
              setStatus((currentTarget as HTMLInputElement).checked ? "done" : "todo");
            }}
          />
          <span class="visually-hidden">Selesai: ${title}</span>
        </label>
        <div class="task-body">
          ${titleInput(task, prefix, (next) => {
            actions.update(task, { title: next });
          })}
          ${taskMeta(props)}
        </div>
        <button
          id="${prefix}-detail-${id}"
          class="icon-button task-detail-button"
          type="button"
          title="Detail"
          @click=${() => {
            actions.openDetail(id);
          }}
        >
          ${detailIcon}<span class="visually-hidden">Detail ${title}</span>
        </button>
        ${menuButton({
          id: `${prefix}-menu-${id}`,
          className: "icon-button task-menu-button",
          content: html`
            ${moreIcon}<span class="visually-hidden">Tindakan untuk ${title}</span>
          `,
          items: [
            {
              label: "Detail…",
              onSelect: () => {
                actions.openDetail(id);
              },
            },
            ...STATUSES.map(({ value, label }) => ({
              label,
              checked: value === status,
              onSelect: () => {
                setStatus(value);
              },
            })),
            ...(order
              ? [
                  moveItem("Naikkan", order.previousId),
                  moveItem("Turunkan", order.nextId),
                ]
              : []),
            {
              label: "Hapus…",
              danger: true,
              onSelect: () => {
                actions.remove(task);
              },
            },
          ],
        })}
      </div>
      ${subtasks}
    </li>
  `;
};

/** Judul dapat diedit langsung di daftar. Enter menyimpan, Escape membatalkan. */
const titleInput = (
  { id, title }: Task,
  prefix: string,
  onSave: (title: string) => void,
): TemplateResult => {
  const save = (input: HTMLTextAreaElement) => {
    const next = toSingleLine(input.value).trim();
    if (next && next !== title) onSave(next);
    else input.value = title;
  };
  return html`
    <textarea
      id="${prefix}-title-${id}"
      class="task-title"
      rows="1"
      maxlength="500"
      aria-label="Judul tugas"
      .value=${title}
      @change=${({ currentTarget }: Event) => {
        save(currentTarget as HTMLTextAreaElement);
      }}
      @keydown=${(event: KeyboardEvent) => {
        if (event.isComposing) return;
        const input = event.currentTarget as HTMLTextAreaElement;
        if (event.key === "Enter") {
          event.preventDefault();
          save(input);
        } else if (event.key === "Escape" && input.value !== title) {
          // Tanpa ini Escape juga menutup dialog yang memuat daftar ini.
          event.preventDefault();
          input.value = title;
        }
      }}
    ></textarea>
  `;
};

function taskMeta({
  task,
  today,
  projectName,
  showNoteLink,
  showStatus,
  showDueDate,
  parentTitle,
  progress,
}: TaskRowProps): TemplateResult | typeof nothing {
  const { status, priority, dueDate, projectId, pageId } = task;
  const overdue = isOverdue(task, today);
  const items = [
    parentTitle ? html`<span>Bagian dari “${parentTitle}”</span>` : undefined,
    showStatus && (status === "in_progress" || status === "cancelled")
      ? html`<span>${STATUSES.find(({ value }) => value === status)?.label}</span>`
      : undefined,
    dueDate === undefined || !showDueDate
      ? undefined
      : html`
          <span ?data-overdue=${overdue}>
            ${overdue ? "Terlambat, tenggat" : "Tenggat"} ${formatDate(dueDate, today)}
          </span>
        `,
    priority === "medium" || !isOpen(task)
      ? undefined
      : html`
          <span data-priority=${priority}>
            Prioritas
            ${PRIORITIES.find(({ value }) => value === priority)?.label.toLowerCase()}
          </span>
        `,
    progress ? html`<span>${progress}</span>` : undefined,
    projectId && projectName
      ? html`<a href="#/projects/${projectId}">${projectName}</a>`
      : undefined,
    pageId && showNoteLink
      ? html`<a href="#/notes/${pageId}">Catatan terkait</a>`
      : undefined,
  ].filter((item) => item !== undefined);

  return items.length > 0 ? html`<p class="task-meta">${items}</p>` : nothing;
}
