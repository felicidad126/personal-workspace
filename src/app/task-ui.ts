import { pickNote, titleOf } from "@/modules/notes";
import type { TaskUiDeps } from "@/modules/tasks";
import type { Services } from "./services";

/** Sambungan tugas ke project dan catatan, dipakai di semua tempat tugas ditampilkan. */
export const createTaskUi = (
  { tasks, projects, notes, events }: Services,
  onError: (error: unknown) => void,
): TaskUiDeps => ({
  tasks,
  events,
  onError,
  links: {
    projects: () => projects.list(),
    noteTitle: async (id) => {
      const page = await notes.get(id);
      return page && titleOf(page);
    },
    pickNote: () => pickNote(notes, events, onError),
  },
});
