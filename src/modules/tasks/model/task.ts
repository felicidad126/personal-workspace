import { z } from "@/core/validation";
import { baseEntitySchema, dateSchema, idSchema, timestampSchema } from "@/core/types";

export const taskStatusSchema = z.enum(["todo", "in_progress", "done", "cancelled"]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const taskPrioritySchema = z.enum(["low", "medium", "high", "urgent"]);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

export const taskSchema = baseEntitySchema.extend({
  title: z.string().min(1).max(500),
  description: z.string().exactOptional(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  projectId: idSchema.exactOptional(),
  pageId: idSchema.exactOptional(),
  parentTaskId: idSchema.exactOptional(),
  dueDate: dateSchema.exactOptional(),
  completedAt: timestampSchema.exactOptional(),
  position: z.number(),
});
export type Task = z.infer<typeof taskSchema>;

export const isOpen = ({ status }: Pick<Task, "status">): boolean =>
  status === "todo" || status === "in_progress";

export const isOverdue = (
  task: Pick<Task, "status" | "dueDate">,
  today: number,
): boolean => isOpen(task) && task.dueDate !== undefined && task.dueDate < today;

/** Mengganti status beserta `completedAt`, yang hanya ada selama task selesai. */
export function withStatus(task: Task, status: TaskStatus, now: number): Task {
  const { completedAt = now, ...rest } = task;
  return status === "done" ? { ...rest, status, completedAt } : { ...rest, status };
}

export interface TaskNode {
  task: Task;
  subtasks: Task[];
}

/**
 * Mengelompokkan subtask di bawah parent-nya, dengan urutan yang sama. Subtask yang
 * parent-nya tidak ada di `tasks` berdiri sendiri agar tidak pernah tersembunyi.
 */
export function buildTaskTree(tasks: readonly Task[]): TaskNode[] {
  const nodes = new Map<string, TaskNode>();
  for (const task of tasks) {
    if (!task.parentTaskId) nodes.set(task.id, { task, subtasks: [] });
  }
  for (const task of tasks) {
    const parent = task.parentTaskId && nodes.get(task.parentTaskId);
    if (parent) parent.subtasks.push(task);
    else if (task.parentTaskId) nodes.set(task.id, { task, subtasks: [] });
  }
  return [...nodes.values()];
}
