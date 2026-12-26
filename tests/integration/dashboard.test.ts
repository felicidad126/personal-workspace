import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { ValidationError } from "@/core/errors";
import { DAY_MS } from "@/core/utilities";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import {
  IdbPageRelations,
  IdbPageRepository,
} from "@/infrastructure/database/repositories/page-repository";
import { IdbProjectRelations } from "@/infrastructure/database/repositories/project-relations";
import {
  idbTaskReferences,
  IdbTaskRepository,
} from "@/infrastructure/database/repositories/task-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { DashboardService } from "@/modules/dashboard/services/dashboard-service";
import { NoteService } from "@/modules/notes/services/note-service";
import { ProjectService } from "@/modules/projects/services/project-service";
import { TaskService } from "@/modules/tasks/services/task-service";
import { newPage, newProject, newTask, openTestDatabase, WORKSPACE_ID } from "./support";

const TODAY = Date.UTC(2026, 11, 24);

let db: Database;
let taskRows: IdbTaskRepository;
let projectRows: IdbEntityRepository<"projects">;
let pageRows: IdbPageRepository;
let notes: NoteService;
let dashboard: DashboardService;
const onInvalidRecord = vi.fn();

beforeEach(async () => {
  db = await openTestDatabase();
  onInvalidRecord.mockClear();
  let now = 1000;
  const options = { clock: () => ++now, onInvalidRecord };
  taskRows = new IdbTaskRepository(db, "tasks", options);
  projectRows = new IdbEntityRepository(db, "projects", options);
  pageRows = new IdbPageRepository(db, "pages", options);
  const attachments = new IdbEntityRepository(db, "attachments", options);
  const shared = {
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    events: createEventBus<DomainEvent>((error) => {
      throw error;
    }),
  };
  notes = new NoteService({
    ...shared,
    pages: pageRows,
    relations: new IdbPageRelations(db, pageRows, taskRows, attachments),
  });
  dashboard = new DashboardService({
    notes,
    tasks: new TaskService({
      ...shared,
      tasks: taskRows,
      references: idbTaskReferences,
    }),
    projects: new ProjectService({
      ...shared,
      projects: projectRows,
      relations: new IdbProjectRelations({
        tasks: taskRows,
        pages: pageRows,
        attachments,
      }),
    }),
  });
});

/** Dibuat berurutan, sehingga yang terakhir adalah yang terbaru. */
async function createPages(...pages: Parameters<typeof newPage>[0][]) {
  for (const page of pages) await pageRows.create(newPage(page));
}

describe("NoteService.listRecent", () => {
  const recentTitles = async (limit: number) =>
    (await notes.listRecent(limit)).map(({ title }) => title);

  it("mengembalikan yang terakhir diubah, tanpa arsip", async () => {
    const oldest = await pageRows.create(newPage({ title: "A" }));
    await createPages({ title: "B" }, { title: "C" }, { title: "D", archived: true });
    expect(await recentTitles(2)).toEqual(["C", "B"]);

    await notes.save({ ...oldest, title: "A baru" });
    expect(await recentTitles(2)).toEqual(["A baru", "C"]);
    expect(await recentTitles(9)).toEqual(["A baru", "C", "B"]);
  });

  it("melewati dan melaporkan catatan yang tidak valid", async () => {
    await createPages({ title: "Lama" }, { title: "Rusak" }, { title: "Baru" });
    const [, broken] = await db.getAllFromIndex("pages", "byUpdatedAt");
    if (!broken) throw new Error("Catatan contoh tidak ada");
    await db.put("pages", { ...broken, tags: "bukan daftar" as unknown as string[] });

    expect(await recentTitles(2)).toEqual(["Baru", "Lama"]);
    expect(onInvalidRecord).toHaveBeenCalledExactlyOnceWith(expect.any(ValidationError));
  });

  it("berhenti membaca setelah cukup", async () => {
    await createPages({ title: "Rusak" }, { title: "B" }, { title: "C" }, { title: "D" });
    const [broken] = await db.getAllFromIndex("pages", "byUpdatedAt");
    if (!broken) throw new Error("Catatan contoh tidak ada");
    await db.put("pages", { ...broken, tags: "bukan daftar" as unknown as string[] });

    expect(await recentTitles(2)).toEqual(["D", "C"]);
    expect(onInvalidRecord).not.toHaveBeenCalled();
  });
});

describe("DashboardService", () => {
  it("mengenali workspace yang masih kosong", async () => {
    expect(await dashboard.load(TODAY)).toMatchObject({
      today: TODAY,
      agenda: { overdue: [], today: [], upcoming: [] },
      projects: [],
      notes: [],
      isEmpty: true,
    });

    await taskRows.create(newTask());
    expect((await dashboard.load(TODAY)).isEmpty).toBe(false);
  });

  it("mengelompokkan tugas beserta nama project dan induknya", async () => {
    const project = await projectRows.create(newProject({ name: "Renovasi" }));
    const parent = await taskRows.create(newTask({ title: "Cat dinding" }));
    const subtask = await taskRows.create(
      newTask({ title: "Beli kuas", parentTaskId: parent.id, dueDate: TODAY }),
    );
    await taskRows.create(
      newTask({ title: "Ukur", projectId: project.id, dueDate: TODAY - DAY_MS }),
    );

    const { agenda, projectNames, taskTitles } = await dashboard.load(TODAY);
    expect(agenda.overdue.map(({ title }) => title)).toEqual(["Ukur"]);
    expect(agenda.today).toEqual([subtask]);
    expect(projectNames.get(project.id)).toBe("Renovasi");
    expect(taskTitles.get(parent.id)).toBe("Cat dinding");
  });

  it("menampilkan project aktif menurut tenggat, yang tanpa tenggat di akhir", async () => {
    for (const project of [
      { name: "Zaitun" },
      { name: "Anggrek" },
      { name: "Nanti", dueDate: TODAY + 9 * DAY_MS },
      { name: "Lewat", dueDate: TODAY - DAY_MS },
      { name: "Arsip", archived: true },
      { name: "Ditunda", status: "on_hold" as const },
      { name: "Beres", status: "completed" as const },
    ]) {
      await projectRows.create(newProject(project));
    }

    const { projects } = await dashboard.load(TODAY);
    const names = projects.map(({ project }) => project.name);
    expect(names).toEqual(["Lewat", "Nanti", "Anggrek", "Zaitun"]);
  });

  it("menghitung tugas project tanpa subtugas dan yang dibatalkan", async () => {
    const { id: projectId } = await projectRows.create(newProject());
    const parent = await taskRows.create(newTask({ projectId }));
    for (const fields of [
      { status: "in_progress" as const },
      { status: "done" as const },
      { status: "cancelled" as const },
      { parentTaskId: parent.id },
    ]) {
      await taskRows.create(newTask({ projectId, ...fields }));
    }
    await taskRows.create(newTask());

    const [entry] = (await dashboard.load(TODAY)).projects;
    expect(entry).toMatchObject({ openTasks: 2, totalTasks: 3 });
  });

  it("menghitung tugas terbuka yang tidak masuk agenda, tanpa subtugas", async () => {
    const parent = await taskRows.create(newTask({ title: "Tanpa tenggat" }));
    for (const fields of [
      { dueDate: TODAY + 30 * DAY_MS },
      { dueDate: TODAY },
      { status: "done" as const },
      { parentTaskId: parent.id },
    ]) {
      await taskRows.create(newTask(fields));
    }

    expect((await dashboard.load(TODAY)).otherOpenTasks).toBe(2);
  });

  it("memuat lima catatan terbaru yang tidak diarsipkan", async () => {
    await createPages(...["1", "2", "3", "4", "5", "6"].map((title) => ({ title })), {
      title: "arsip",
      archived: true,
    });

    const titles = (await dashboard.load(TODAY)).notes.map(({ title }) => title);
    expect(titles).toEqual(["6", "5", "4", "3", "2"]);
  });
});
