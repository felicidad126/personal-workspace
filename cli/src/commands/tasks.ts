import type { ID } from "@/core/types";
import { buildAgenda, isOpen, type Task } from "@/modules/tasks";
import {
  taskPrioritySchema,
  taskStatusSchema,
  type TaskStatus,
} from "@/modules/tasks/model/task";
import { confirmLoss, dataCommand, quoteAll, type DataContext } from "../engine/context";
import {
  isoDate,
  isoTime,
  namesOf,
  noteIdOf,
  patchOf,
  present,
  projectIdOf,
} from "../engine/fields";
import { findMany, findOne } from "../engine/references";
import { CliError } from "../errors";

const STATUSES = taskStatusSchema.options;
const PRIORITIES = taskPrioritySchema.options;

const titleOf = ({ title }: Task): string => title;

const viewOf = (task: Task, names: ReadonlyMap<ID, string>, titles: Map<ID, string>) =>
  present({
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    due: isoDate(task.dueDate),
    project: names.get(task.projectId ?? ""),
    note: names.get(task.pageId ?? ""),
    parent: titles.get(task.parentTaskId ?? ""),
  });

async function viewsOf(context: DataContext, tasks: readonly Task[]) {
  const names = await namesOf(context);
  const all = await context.tasks.list();
  const titles = new Map(all.map(({ id, title }) => [id, title]));
  return tasks.map((task) => viewOf(task, names, titles));
}

const find = async ({ tasks }: DataContext, reference: string): Promise<Task> =>
  findOne(await tasks.list(), reference, "tugas", titleOf);

const setStatus = async (
  { tasks }: DataContext,
  references: readonly string[],
  status: TaskStatus,
): Promise<void> => {
  for (const { id } of findMany(await tasks.list(), references, "tugas", titleOf)) {
    await tasks.update(id, { status });
  }
};

export const taskCommands = {
  agenda: dataCommand({
    summary: "Tugas terlambat, hari ini, dan 7 hari ke depan",
    async run(context) {
      const { overdue, today, upcoming } = buildAgenda(
        await context.tasks.list(),
        context.today,
      );
      return {
        overdue: await viewsOf(context, overdue),
        today: await viewsOf(context, today),
        upcoming: await viewsOf(context, upcoming),
      };
    },
  }),

  "task list": dataCommand({
    summary: "Daftar tugas yang masih terbuka",
    options: {
      all: { type: "boolean", help: "Sertakan yang selesai dan dibatalkan" },
      status: { type: STATUSES, help: "Hanya status ini" },
      priority: { type: PRIORITIES, help: "Hanya prioritas ini" },
      project: { type: "ref", help: "Hanya tugas project ini" },
      "due-until": { type: "date", help: "Tenggat paling lambat tanggal ini" },
    },
    async run(context, input) {
      const projectId = await projectIdOf(context, input.project);
      const dueUntil = input["due-until"];
      const tasks = (await context.tasks.list()).filter(
        (task) =>
          (input.status ? task.status === input.status : input.all || isOpen(task)) &&
          (!input.priority || task.priority === input.priority) &&
          (!projectId || task.projectId === projectId) &&
          (dueUntil === undefined ||
            (task.dueDate !== undefined && task.dueDate <= dueUntil)),
      );
      return viewsOf(context, tasks);
    },
  }),

  "task get": dataCommand({
    summary: "Detail satu tugas beserta subtugasnya",
    args: ["task"],
    async run(context, input) {
      const task = await find(context, input.task);
      const subtasks = await context.tasks.list({ parentTaskId: task.id });
      const [view, ...children] = await viewsOf(context, [task, ...subtasks]);
      return present({
        ...view,
        description: task.description,
        completedAt: isoTime(task.completedAt),
        createdAt: isoTime(task.createdAt),
        updatedAt: isoTime(task.updatedAt),
        subtasks: children.length > 0 ? children : undefined,
      });
    },
  }),

  "task add": dataCommand({
    summary: "Membuat tugas",
    args: ["title"],
    options: {
      due: { type: "date", help: "Tenggat" },
      priority: { type: PRIORITIES, help: "Prioritas; bawaannya medium" },
      status: { type: STATUSES, help: "Status; bawaannya todo" },
      project: { type: "ref", help: "Project pemiliknya" },
      note: { type: "ref", help: "Catatan yang terkait" },
      parent: { type: "ref", help: "Tugas induk; menjadikannya subtugas" },
      description: { type: "text", help: "Deskripsi" },
    },
    writes: true,
    async run(context, input) {
      const parent = input.parent && (await find(context, input.parent));
      if (parent && input.project) {
        throw new CliError("invalid_input", "Subtugas mengikuti project tugas induknya.");
      }
      const task = await context.tasks.create({
        title: input.title,
        ...present({
          priority: input.priority,
          dueDate: input.due,
          projectId: await projectIdOf(context, input.project),
          pageId: await noteIdOf(context, input.note),
          parentTaskId: parent ? parent.id : undefined,
        }),
      });
      const rest = present({ status: input.status, description: input.description });
      if (Object.keys(rest).length > 0) await context.tasks.update(task.id, rest);
      return { id: task.id };
    },
  }),

  "task update": dataCommand({
    summary: "Mengubah tugas; hanya opsi yang ditulis yang berubah",
    args: ["task"],
    options: {
      title: { type: "text", help: "Judul baru" },
      status: { type: STATUSES, help: "Status" },
      priority: { type: PRIORITIES, help: "Prioritas" },
      due: { type: "date", help: "Tenggat", clearable: true },
      project: { type: "ref", help: "Project", clearable: true },
      note: { type: "ref", help: "Catatan yang terkait", clearable: true },
      description: { type: "text", help: "Deskripsi", clearable: true },
    },
    writes: true,
    needsOption: true,
    async run(context, input) {
      const { id } = await find(context, input.task);
      await context.tasks.update(
        id,
        patchOf({
          title: input.title,
          status: input.status,
          priority: input.priority,
          dueDate: input.due,
          projectId: await projectIdOf(context, input.project),
          pageId: await noteIdOf(context, input.note),
          description: input.description,
        }),
      );
      return { id };
    },
  }),

  "task done": dataCommand({
    summary: "Menandai tugas selesai",
    args: ["tasks..."],
    writes: true,
    run: (context, input) => setStatus(context, input.tasks, "done"),
  }),

  "task reopen": dataCommand({
    summary: "Membuka lagi tugas yang selesai atau dibatalkan",
    args: ["tasks..."],
    writes: true,
    run: (context, input) => setStatus(context, input.tasks, "todo"),
  }),

  "task delete": dataCommand({
    summary: "Menghapus tugas beserta subtugasnya",
    args: ["tasks..."],
    writes: true,
    async run(context, input) {
      const all = await context.tasks.list();
      const chosen = findMany(all, input.tasks, "tugas", titleOf);
      const ids = new Set(chosen.map(({ id }) => id));
      const subtasks = all.filter(
        ({ id, parentTaskId = "" }) => ids.has(parentTaskId) && !ids.has(id),
      );
      const extra = subtasks.length > 0 ? ` beserta ${subtasks.length} subtugasnya` : "";
      confirmLoss(context, `Hapus tugas ${quoteAll(chosen.map(titleOf))}${extra}?`);
      for (const { id } of chosen) await context.tasks.delete(id);
    },
  }),
};
