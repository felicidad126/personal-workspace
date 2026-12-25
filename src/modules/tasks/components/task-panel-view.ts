import { html, nothing, type TemplateResult } from "lit-html";
import { toSingleLine } from "@/core/utilities";
import { closeIcon } from "@/shared/components/icons";
import { selectField } from "@/shared/components/select";
import { formatDateTime, toDateInputValue } from "@/shared/format";
import type { Task } from "../model/task";
import type { TaskChanges } from "../services/task-service";
import { PRIORITIES, projectOptions, type ProjectOption, STATUSES } from "./task-ui";

/** Isi kolom teks selama diedit. */
export interface TaskDraft {
  title?: string;
  description?: string;
}

export interface TaskPanelState {
  task: Task | undefined;
  parentTitle: string | undefined;
  noteTitle: string | undefined;
  projects: ProjectOption[];
  draft: TaskDraft;
  error: string;
}

export interface TaskPanelActions {
  change: (changes: TaskChanges) => void;
  edit: (draft: TaskDraft) => void;
  finishEditing: () => void;
  requestClose: () => void;
  remove: (task: Task) => void;
  pickNote: () => void;
}

export const taskPanelTemplate = (
  state: TaskPanelState,
  actions: TaskPanelActions,
  subtasksHost: HTMLElement,
): TemplateResult => {
  const { task, parentTitle, projects, draft, error } = state;
  if (!task) return html``;
  const { change, edit, finishEditing, requestClose, remove } = actions;

  return html`
    <header class="panel-header">
      <h1>Detail tugas</h1>
      <button class="icon-button" type="button" @click=${requestClose}>
        ${closeIcon}<span class="visually-hidden">Tutup</span>
      </button>
    </header>
    <p role="alert" class="field-hint" data-invalid>${error}</p>

    ${titleField(task, draft, actions)}
    ${
      task.parentTaskId
        ? html`<p class="field-hint">Subtugas dari “${parentTitle}”</p>`
        : nothing
    }

    <div class="field-row">
      ${selectField({
        label: "Status",
        options: STATUSES,
        value: task.status,
        onChange: (status) => {
          change({ status });
        },
      })}
      ${selectField({
        label: "Prioritas",
        options: PRIORITIES,
        value: task.priority,
        onChange: (priority) => {
          change({ priority });
        },
      })}
      ${dueDateField(task, change)}
      ${
        task.parentTaskId
          ? nothing
          : selectField({
              label: "Project",
              options: [
                { value: "", label: "Tanpa project" },
                ...projectOptions(projects, task.projectId),
              ],
              value: task.projectId ?? "",
              onChange: (projectId) => {
                change({ projectId: projectId || undefined });
              },
            })
      }
    </div>

    <label class="field">
      <span>Deskripsi</span>
      <textarea
        class="input"
        rows="4"
        .value=${draft.description ?? task.description ?? ""}
        @input=${({ currentTarget }: Event) => {
          edit({ description: (currentTarget as HTMLTextAreaElement).value });
        }}
        @change=${finishEditing}
      ></textarea>
    </label>

    ${noteSection(task, state.noteTitle, actions)}
    ${
      task.parentTaskId
        ? nothing
        : html`
            <section class="field" aria-labelledby="subtasks-heading">
              <h2 id="subtasks-heading">Subtugas</h2>
              ${subtasksHost}
            </section>
          `
    }

    <footer class="panel-footer">
      <p class="field-hint">
        Dibuat ${formatDateTime(task.createdAt)}.
        ${
          task.completedAt === undefined
            ? nothing
            : html`Selesai ${formatDateTime(task.completedAt)}.`
        }
      </p>
      <button
        class="button"
        data-variant="danger"
        type="button"
        @click=${() => {
          remove(task);
        }}
      >
        Hapus tugas…
      </button>
    </footer>
  `;
};

const titleField = (
  task: Task,
  draft: TaskDraft,
  { edit, finishEditing }: TaskPanelActions,
): TemplateResult => {
  const title = draft.title ?? task.title;
  const isEmpty = !title.trim();
  // Panel subtugas dapat terbuka di atas panel induknya.
  const hintId = `task-title-hint-${task.id}`;
  return html`
    <div class="field">
      <label class="field">
        <span>Judul</span>
        <textarea
          class="input"
          rows="1"
          maxlength="500"
          aria-invalid=${isEmpty ? "true" : nothing}
          aria-describedby=${isEmpty ? hintId : nothing}
          .value=${title}
          @input=${({ currentTarget }: Event) => {
            const { value } = currentTarget as HTMLTextAreaElement;
            edit({ title: toSingleLine(value) });
          }}
          @change=${finishEditing}
          @keydown=${(event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.isComposing) event.preventDefault();
          }}
        ></textarea>
      </label>
      <p id=${hintId} class="field-hint" data-invalid ?hidden=${!isEmpty}>
        Tugas harus punya judul. Judul sebelumnya dipakai bila kolom ini dibiarkan kosong.
      </p>
    </div>
  `;
};

const dueDateField = (
  { dueDate }: Task,
  change: TaskPanelActions["change"],
): TemplateResult => html`
  <label class="field">
    <span>Tenggat</span>
    <input
      class="input"
      type="date"
      min="1970-01-01"
      max="9999-12-31"
      .value=${toDateInputValue(dueDate)}
      @change=${({ currentTarget }: Event) => {
        const input = currentTarget as HTMLInputElement;
        // Selama tahunnya masih diketik, isinya belum valid.
        if (!input.validity.valid) return;
        change({ dueDate: input.value ? input.valueAsNumber : undefined });
      }}
    />
  </label>
`;

const noteSection = (
  { id, pageId }: Task,
  noteTitle: string | undefined,
  { change, pickNote, requestClose }: TaskPanelActions,
): TemplateResult => {
  const isLinked = pageId !== undefined && noteTitle !== undefined;
  const unlink = ({ currentTarget }: Event) => {
    change({ pageId: undefined });
    // Tombol ini hilang setelah tautannya dilepas.
    const pickButton = (currentTarget as HTMLElement).previousElementSibling;
    (pickButton as HTMLElement).focus();
  };
  return html`
    <section class="field" aria-labelledby="task-note-heading-${id}">
      <h2 id="task-note-heading-${id}">Catatan terkait</h2>
      ${
        isLinked
          ? html`<a href="#/notes/${pageId}" @click=${requestClose}>${noteTitle}</a>`
          : nothing
      }
      <div class="button-row">
        <button class="button" type="button" @click=${pickNote}>
          ${isLinked ? "Ganti…" : "Tautkan catatan…"}
        </button>
        ${
          isLinked
            ? html`<button class="button" type="button" @click=${unlink}>Lepas</button>`
            : nothing
        }
      </div>
    </section>
  `;
};
