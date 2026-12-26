import { titleOf as titleOfNote } from "@/modules/notes";
import { isOpen } from "@/modules/tasks";
import {
  projectColorSchema,
  projectStatusSchema,
  type Project,
} from "@/modules/projects/model/project";
import { confirmLoss, dataCommand, quoteAll, type DataContext } from "../engine/context";
import { isoDate, isoTime, patchOf, present } from "../engine/fields";
import { findMany, findOne } from "../engine/references";

const STATUSES = projectStatusSchema.options;
const COLORS = projectColorSchema.options;

const nameOf = ({ name }: Project): string => name;

const viewOf = (project: Project) =>
  present({
    id: project.id,
    name: project.name,
    status: project.status,
    start: isoDate(project.startDate),
    due: isoDate(project.dueDate),
    archived: project.archived || undefined,
  });

const find = async ({ projects }: DataContext, reference: string): Promise<Project> =>
  findOne(await projects.list(), reference, "project", nameOf);

export const projectCommands = {
  "project list": dataCommand({
    summary: "Daftar project",
    options: {
      status: { type: STATUSES, help: "Hanya status ini" },
      all: { type: "boolean", help: "Sertakan yang diarsipkan" },
    },
    async run({ projects, tasks }, input) {
      const allTasks = await tasks.list();
      return (await projects.list())
        .filter(
          ({ status, archived }) =>
            (input.all || !archived) && (!input.status || status === input.status),
        )
        .map((project) => ({
          ...viewOf(project),
          openTasks: allTasks.filter(
            (task) => task.projectId === project.id && isOpen(task),
          ).length,
        }));
    },
  }),

  "project get": dataCommand({
    summary: "Detail project beserta tugas dan catatannya",
    args: ["project"],
    async run(context, input) {
      const project = await find(context, input.project);
      const tasks = await context.tasks.list({ projectId: project.id });
      const notes = await context.notes.listByProject(project.id);
      return {
        ...viewOf(project),
        ...present({ description: project.description, color: project.color }),
        updatedAt: isoTime(project.updatedAt),
        tasks: tasks.map(({ id, title, status, dueDate }) =>
          present({ id, title, status, due: isoDate(dueDate) }),
        ),
        notes: notes.map((page) => ({ id: page.id, title: titleOfNote(page) })),
      };
    },
  }),

  "project add": dataCommand({
    summary: "Membuat project",
    args: ["name"],
    options: {
      description: { type: "text", help: "Deskripsi" },
      status: { type: STATUSES, help: "Status; bawaannya active" },
      color: { type: COLORS, help: "Warna penanda" },
      start: { type: "date", help: "Tanggal mulai" },
      due: { type: "date", help: "Tenggat" },
    },
    writes: true,
    async run({ projects }, input) {
      const { id } = await projects.create({
        name: input.name,
        status: input.status ?? "active",
        ...present({
          description: input.description,
          color: input.color,
          startDate: input.start,
          dueDate: input.due,
        }),
      });
      return { id };
    },
  }),

  "project update": dataCommand({
    summary: "Mengubah project; hanya opsi yang ditulis yang berubah",
    args: ["project"],
    options: {
      name: { type: "text", help: "Nama baru" },
      description: { type: "text", help: "Deskripsi", clearable: true },
      status: { type: STATUSES, help: "Status" },
      color: { type: COLORS, help: "Warna penanda", clearable: true },
      start: { type: "date", help: "Tanggal mulai", clearable: true },
      due: { type: "date", help: "Tenggat", clearable: true },
      archived: { type: "boolean", help: "Arsipkan, atau --no-archived" },
    },
    writes: true,
    needsOption: true,
    async run(context, input) {
      const { id } = await find(context, input.project);
      const { name, description, status, color, start, due, archived } = input;
      await context.projects.update(
        id,
        patchOf({
          name,
          description,
          status,
          color,
          startDate: start,
          dueDate: due,
          archived,
        }),
      );
      return { id };
    },
  }),

  "project delete": dataCommand({
    summary: "Menghapus project; tugas dan catatannya dilepas, bukan dihapus",
    args: ["projects..."],
    writes: true,
    async run(context, input) {
      const all = await context.projects.list();
      const chosen = findMany(all, input.projects, "project", nameOf);
      confirmLoss(
        context,
        `Hapus project ${quoteAll(chosen.map(nameOf))}? Tugas dan catatannya tetap ada, tanpa project.`,
      );
      for (const { id } of chosen) await context.projects.delete(id);
    },
  }),
};
