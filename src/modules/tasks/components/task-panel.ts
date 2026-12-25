import type { ID } from "@/core/types";
import { createStore, debounce } from "@/core/utilities";
import { confirmAction, openDialog } from "@/shared/components/dialog";
import { describeError } from "@/shared/error-message";
import { keepLoaded } from "@/shared/live-data";
import { mountView } from "@/shared/view";
import type { TaskChanges } from "../services/task-service";
import { deleteTask } from "./delete-task";
import { mountTaskList } from "./task-list";
import {
  taskPanelTemplate,
  type TaskDraft,
  type TaskPanelActions,
  type TaskPanelState,
} from "./task-panel-view";
import type { TaskUiDeps } from "./task-ui";

const TEXT_SAVE_DELAY_MS = 500;

/**
 * Membuka semua keterangan satu tugas. Setiap perubahan langsung disimpan, dan panel baru
 * menutup setelah teks terakhir tersimpan.
 */
export async function openTaskPanel(id: ID, deps: TaskUiDeps): Promise<void> {
  const { tasks, links, events, onError } = deps;
  const store = createStore<TaskPanelState>({
    task: undefined,
    parentTitle: undefined,
    noteTitle: undefined,
    projects: [],
    draft: {},
    error: "",
  });
  /** Bagian dari `draft` yang belum tersimpan. */
  let unsaved: TaskDraft = {};
  let lastSave = Promise.resolve();
  let isClosed = false;
  let close: () => void = () => undefined;

  const load = async () => {
    const task = await tasks.get(id);
    if (!task) {
      unsaved = {};
      close();
      return;
    }
    const [parent, noteTitle, projects] = await Promise.all([
      task.parentTaskId ? tasks.get(task.parentTaskId) : undefined,
      task.pageId ? links.noteTitle(task.pageId) : undefined,
      links.projects(),
    ]);
    store.set({ task, parentTitle: parent?.title, noteTitle, projects });
  };

  const showError = (error: unknown) => {
    if (isClosed) onError(error);
    else store.set({ error: describeError(error) });
  };
  const save = async (changes: TaskChanges) => {
    await tasks.update(id, changes);
    store.set({ error: "" });
  };

  const saveUnsaved = async () => {
    const pending = unsaved;
    unsaved = {};
    const { title, description } = pending;
    const changes: TaskChanges = {
      ...(title?.trim() && { title }),
      ...(description !== undefined && { description: description || undefined }),
    };
    if (Object.keys(changes).length === 0) return;
    try {
      await save(changes);
    } catch (error) {
      unsaved = { ...pending, ...unsaved };
      throw error;
    }
  };
  /** Berurutan, sehingga menutup panel juga menunggu penyimpanan yang masih berjalan. */
  const saveDraft = (): Promise<void> => {
    saveDraftSoon.cancel();
    lastSave = lastSave.catch(() => undefined).then(saveUnsaved);
    return lastSave;
  };
  const saveDraftSoon = debounce(() => {
    saveDraft().catch(showError);
  }, TEXT_SAVE_DELAY_MS);

  /** Kolom kembali menampilkan data tersimpan, termasuk perubahan dari tab lain. */
  const finishEditing = async () => {
    await saveDraft();
    await load();
    if (Object.keys(unsaved).length === 0) store.set({ draft: {} });
  };

  const requestClose = async () => {
    try {
      await saveDraft();
    } catch (error) {
      showError(error);
      const isDiscarded = await confirmAction({
        title: "Tutup tanpa menyimpan?",
        message: "Perubahan terakhir pada tugas ini belum tersimpan.",
        confirmLabel: "Buang perubahan",
      });
      if (!isDiscarded) return;
      unsaved = {};
    }
    close();
  };

  const actions: TaskPanelActions = {
    change: (changes) => {
      save(changes).catch(showError);
    },
    edit: (draft) => {
      unsaved = { ...unsaved, ...draft };
      store.set({ draft: { ...store.get().draft, ...draft } });
      saveDraftSoon();
    },
    finishEditing: () => {
      finishEditing().catch(showError);
    },
    requestClose: () => void requestClose(),
    remove: (task) => {
      deleteTask(task, tasks).catch(showError);
    },
    pickNote: () => {
      links
        .pickNote()
        .then((pageId) => (pageId ? save({ pageId }) : undefined))
        .catch(showError);
    },
  };
  const saveWhenHidden = () => {
    if (document.visibilityState === "hidden") saveDraftSoon.flush();
  };

  await load();
  const { task } = store.get();
  if (!task) return;
  const subtasksHost = document.createElement("div");
  subtasksHost.className = "task-section";

  await openDialog<never>(
    (dialog, closeDialog) => {
      close = closeDialog;
      const unmountPanel = mountView(dialog, store, (state) =>
        taskPanelTemplate(state, actions, subtasksHost),
      );
      const unmountSubtasks = task.parentTaskId
        ? undefined
        : mountTaskList(subtasksHost, deps, {
            scope: { parentTaskId: id },
            addLabel: "Tambah subtugas",
            defaults: () => ({ parentTaskId: id }),
          });
      const stopLoading = keepLoaded(
        events,
        ["task.saved", "task.deleted", "project.saved", "project.deleted", "page.saved"],
        load,
        onError,
      );
      document.addEventListener("visibilitychange", saveWhenHidden);

      dialog.addEventListener("close", () => {
        isClosed = true;
        document.removeEventListener("visibilitychange", saveWhenHidden);
        stopLoading();
        unmountSubtasks?.();
        unmountPanel();
        // Browser tetap menutup bila Escape ditekan berulang tanpa interaksi lain.
        saveDraft().catch(onError);
      });
    },
    { className: "dialog panel", onCloseRequest: actions.requestClose },
  );
}
