import { DAY_MS } from "@/core/utilities";
import { isOpen, type Task, type TaskPriority } from "./task";

/** Tugas terbuka yang perlu diperhatikan, menurut tenggatnya. */
export interface Agenda {
  overdue: Task[];
  today: Task[];
  /** Mulai besok. */
  upcoming: Task[];
}

const URGENCY: Record<TaskPriority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/**
 * Subtask ikut bila punya tenggat sendiri. Hari terakhir `upcoming` adalah `days` hari
 * setelah `today`.
 */
export function buildAgenda(tasks: readonly Task[], today: number, days = 7): Agenda {
  const agenda: Agenda = { overdue: [], today: [], upcoming: [] };
  const lastDay = today + days * DAY_MS;
  for (const task of tasks) {
    const { dueDate } = task;
    if (!isOpen(task) || dueDate === undefined || dueDate > lastDay) continue;
    if (dueDate < today) agenda.overdue.push(task);
    else if (dueDate === today) agenda.today.push(task);
    else agenda.upcoming.push(task);
  }
  for (const group of Object.values(agenda) as Task[][]) group.sort(byUrgency);
  return agenda;
}

const byUrgency = (a: Task, b: Task): number =>
  (a.dueDate ?? 0) - (b.dueDate ?? 0) ||
  URGENCY[a.priority] - URGENCY[b.priority] ||
  a.position - b.position;
