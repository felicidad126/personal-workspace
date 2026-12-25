import type { ID } from "@/core/types";
import { deleteTask } from "./delete-task";
import { openTaskPanel } from "./task-panel";
import type { TaskRowActions } from "./task-row";
import { STATUSES, type TaskUiDeps } from "./task-ui";

interface TaskActionsOptions {
  /** Sama dengan `prefix` yang diberikan ke `taskRow`. */
  prefix: string;
  /** Untuk screen reader, karena barisnya dapat berpindah atau hilang. */
  announce: (message: string) => void;
  redraw: () => void;
}

/** Tindakan pada baris tugas, dipakai semua daftar yang menampilkan `taskRow`. */
export function createTaskActions(
  deps: TaskUiDeps,
  { prefix, announce, redraw }: TaskActionsOptions,
): TaskRowActions {
  const { tasks, onError } = deps;

  const run = (action: Promise<unknown>) => {
    action.catch((error: unknown) => {
      onError(error);
      // Mengembalikan kontrol yang sudah terlanjur berubah ke data sebenarnya.
      redraw();
    });
  };
  const openDetail = async (id: ID) => {
    await openTaskPanel(id, deps);
    // Barisnya bisa sudah pindah kelompok, sehingga tombol semula tidak ada lagi dan fokus
    // tertinggal di panel yang baru saja ditutup.
    const { activeElement } = document;
    if (
      activeElement !== document.body &&
      !activeElement?.closest("dialog:not([open])")
    ) {
      return;
    }
    // Di layar sempit tombol detailnya tersembunyi.
    [`${prefix}-detail-${id}`, `${prefix}-menu-${id}-trigger`]
      .map((elementId) => document.getElementById(elementId))
      .find((button) => button?.checkVisibility())
      ?.focus();
  };

  return {
    update: ({ id, title }, changes) => {
      const label = STATUSES.find(({ value }) => value === changes.status)?.label;
      run(
        tasks.update(id, changes).then(() => {
          if (label) announce(`${title}: ${label}`);
        }),
      );
    },
    swap: (id, otherId) => {
      run(tasks.swap(id, otherId));
    },
    openDetail: (id) => {
      run(openDetail(id));
    },
    remove: (task) => {
      run(deleteTask(task, tasks));
    },
  };
}
