import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { createStore, today, type Store } from "@/core/utilities";
import { emptyState } from "@/shared/components/empty-state";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import {
  buildTaskTree,
  isOpen,
  type Task,
  type TaskNode,
  type TaskStatus,
} from "../model/task";
import type { NewTask, TaskScope } from "../services/task-service";
import { createTaskActions } from "./task-actions";
import {
  filterTasks,
  NO_FILTER,
  NO_PROJECT,
  taskFilterControls,
  type TaskFilter,
} from "./task-filter";
import { taskRow } from "./task-row";
import { type ProjectOption, STATUSES, type TaskUiDeps } from "./task-ui";

export interface TaskListOptions {
  scope?: TaskScope;
  /** Bila diisi, daftar dapat disaring dan pilihannya disimpan di sini. */
  filter?: Store<TaskFilter>;
  /** Mengelompokkan menurut status. Tanpa ini semua tugas tampil dalam satu daftar. */
  isGrouped?: boolean;
  /** Label kolom tambah, misalnya "Tambah tugas". */
  addLabel: string;
  /** Isi awal tugas yang ditambahkan dari daftar ini. */
  defaults?: () => Omit<NewTask, "title">;
}

interface TaskListState {
  /** `undefined` sampai pemuatan pertama selesai. */
  tasks: Task[] | undefined;
  projects: ProjectOption[];
  /** Dibacakan screen reader, karena tugas dapat berpindah ke kelompok yang tertutup. */
  announcement: string;
}

/** Yang sedang dikerjakan tampil lebih dulu daripada yang belum dimulai. */
const GROUP_ORDER: readonly TaskStatus[] = ["in_progress", "todo", "done", "cancelled"];

interface DrawContext {
  /** Nama project menurut ID. */
  names: ReadonlyMap<ID, string>;
  now: number;
}

let listCount = 0;

/** Daftar tugas yang selalu terkini, lengkap dengan kolom untuk menambah. */
export function mountTaskList(
  root: HTMLElement,
  deps: TaskUiDeps,
  options: TaskListOptions,
): Unmount {
  const { tasks: service, links, events, onError } = deps;
  const { scope, filter, addLabel, isGrouped = false } = options;
  const prefix = `tasks-${++listCount}`;
  const store = createStore<TaskListState>({
    tasks: undefined,
    projects: [],
    announcement: "",
  });

  const load = async () => {
    const [tasks, projects] = await Promise.all([service.list(scope), links.projects()]);
    const selected = filter?.get().project;
    const isKnown = projects.some(({ id }) => id === selected);
    // Project yang dipakai menyaring bisa saja baru dihapus.
    if (selected && selected !== NO_PROJECT && !isKnown) filter.set({ project: "" });
    store.set({ tasks, projects });
  };
  const redraw = () => {
    store.set({});
  };
  const actions = createTaskActions(deps, {
    prefix,
    announce: (announcement) => {
      store.set({ announcement });
    },
    redraw,
  });

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const input = root.querySelector<HTMLInputElement>(".task-add input");
    const title = input?.value.trim();
    if (!input || !title) return;
    const { project, priority } = filter?.get() ?? NO_FILTER;
    // Tugas baru mengikuti filter yang aktif, agar tidak langsung hilang dari daftar.
    const matching = {
      ...(project && project !== NO_PROJECT && { projectId: project }),
      ...(priority && { priority }),
    };
    input.value = "";
    service
      .create({ ...matching, ...options.defaults?.(), title })
      .catch((error: unknown) => {
        input.value ||= title;
        onError(error);
      });
  };

  const row = (
    { task, subtasks }: TaskNode,
    siblings: readonly Task[],
    { names, now }: DrawContext,
  ): TemplateResult => {
    const index = siblings.indexOf(task);
    const isSubtask = task.parentTaskId !== undefined;
    const closed = subtasks.filter((subtask) => !isOpen(subtask)).length;
    return taskRow({
      task,
      prefix,
      today: now,
      projectName:
        isSubtask || (scope && "projectId" in scope) || !task.projectId
          ? undefined
          : names.get(task.projectId),
      showStatus: isSubtask || !isGrouped,
      showNoteLink: !(scope && "pageId" in scope),
      showDueDate: true,
      order: { previousId: siblings[index - 1]?.id, nextId: siblings[index + 1]?.id },
      progress:
        subtasks.length > 0
          ? `${closed} dari ${subtasks.length} subtugas selesai`
          : undefined,
      subtasks:
        subtasks.length > 0
          ? html`
              <ul class="task-list" aria-label="Subtugas ${task.title}">
                ${repeat(
                  subtasks,
                  ({ id }) => id,
                  (subtask) =>
                    row({ task: subtask, subtasks: [] }, subtasks, { names, now }),
                )}
              </ul>
            `
          : nothing,
      actions,
    });
  };

  const list = (
    nodes: readonly TaskNode[],
    context: DrawContext,
    canReorder: boolean,
  ): TemplateResult => {
    const siblings = canReorder ? nodes.map(({ task }) => task) : [];
    return html`
      <ul class="task-list">
        ${repeat(
          nodes,
          ({ task }) => task.id,
          (node) => row(node, siblings, context),
        )}
      </ul>
    `;
  };

  const group = (
    status: TaskStatus,
    nodes: TaskNode[],
    context: DrawContext,
  ): TemplateResult | typeof nothing => {
    if (nodes.length === 0) return nothing;
    const isOpenGroup = isOpen({ status });
    // Yang baru selesai paling mungkin dicari lagi.
    if (!isOpenGroup) nodes.sort((a, b) => closedAt(b.task) - closedAt(a.task));
    return html`
      <details class="task-group" ?open=${isOpenGroup}>
        <summary>
          ${STATUSES.find(({ value }) => value === status)?.label}
          <span class="count">${nodes.length}</span>
        </summary>
        ${list(nodes, context, isOpenGroup)}
      </details>
    `;
  };

  const content = ({ tasks, projects }: TaskListState) => {
    if (!tasks) return nothing;
    if (tasks.length === 0) {
      return isGrouped
        ? emptyState({
            title: "Belum ada tugas",
            description: "Tulis tugas pertama di kolom di atas, lalu tekan Enter.",
          })
        : nothing;
    }
    const context: DrawContext = {
      names: new Map(projects.map(({ id, name }) => [id, name])),
      now: today(),
    };
    const nodes = filterTasks(buildTaskTree(tasks), filter?.get() ?? NO_FILTER);
    if (nodes.length === 0) {
      return emptyState({
        title: "Tidak ada tugas yang cocok",
        description: "Ubah filter untuk melihat tugas lainnya.",
      });
    }
    if (!isGrouped) return list(nodes, context, true);
    return GROUP_ORDER.map((status) =>
      group(
        status,
        nodes.filter(({ task }) => task.status === status),
        context,
      ),
    );
  };

  const unmount = mountView(
    root,
    store,
    (state) => html`
      <form class="task-add" @submit=${add}>
        <input
          class="input"
          type="text"
          maxlength="500"
          aria-label=${addLabel}
          placeholder=${addLabel}
          autocomplete="off"
          enterkeyhint="done"
        />
        <button class="button" type="submit">Tambah</button>
      </form>
      ${filter ? taskFilterControls(filter, state.projects) : nothing} ${content(state)}
      <p role="status" class="visually-hidden">${state.announcement}</p>
    `,
  );
  const stopLoading = keepLoaded(
    events,
    ["task.saved", "task.deleted", "project.saved", "project.deleted"],
    load,
    onError,
  );
  const unsubscribeFilter = filter?.subscribe(redraw);
  // Hari bisa sudah berganti selama aplikasi dibiarkan terbuka.
  document.addEventListener("visibilitychange", redraw);

  return () => {
    document.removeEventListener("visibilitychange", redraw);
    unsubscribeFilter?.();
    stopLoading();
    unmount();
  };
}

const closedAt = ({ completedAt, updatedAt }: Task): number => completedAt ?? updatedAt;
