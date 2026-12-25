import { confirmAction } from "@/shared/components/dialog";
import type { Task } from "../model/task";
import type { TaskService } from "../services/task-service";

/** Menghapus setelah disetujui. Jumlah subtask disebutkan karena ikut terhapus. */
export async function deleteTask(
  { id, title }: Pick<Task, "id" | "title">,
  tasks: TaskService,
): Promise<void> {
  const { length } = await tasks.list({ parentTaskId: id });
  const confirmed = await confirmAction({
    title: "Hapus tugas ini?",
    message:
      length > 0
        ? `“${title}” dan ${length} subtugasnya akan dihapus permanen.`
        : `“${title}” akan dihapus permanen.`,
    confirmLabel: "Hapus tugas",
  });
  if (confirmed) await tasks.delete(id);
}
