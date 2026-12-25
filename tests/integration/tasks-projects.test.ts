import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { NotFoundError, ValidationError } from "@/core/errors";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { IdbPageRepository } from "@/infrastructure/database/repositories/page-repository";
import { IdbProjectRelations } from "@/infrastructure/database/repositories/project-relations";
import {
  idbTaskReferences,
  IdbTaskRepository,
} from "@/infrastructure/database/repositories/task-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { ProjectService } from "@/modules/projects/services/project-service";
import { TaskService } from "@/modules/tasks/services/task-service";
import { newPage, newTask, openTestDatabase, WORKSPACE_ID } from "./support";

let db: Database;
let now: number;
let events: DomainEvent[];
let tasks: TaskService;
let projects: ProjectService;
let taskRows: IdbTaskRepository;
let pageRows: IdbPageRepository;
let attachmentRows: IdbEntityRepository<"attachments">;

beforeEach(async () => {
  db = await openTestDatabase();
  now = 1000;
  events = [];
  const clock = () => ++now;
  const options = { clock, onInvalidRecord: vi.fn() };
  const bus = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  bus.subscribeAll((event) => events.push(event));
  taskRows = new IdbTaskRepository(db, "tasks", options);
  pageRows = new IdbPageRepository(db, "pages", options);
  attachmentRows = new IdbEntityRepository(db, "attachments", options);
  const shared = {
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    events: bus,
  };
  tasks = new TaskService({
    ...shared,
    tasks: taskRows,
    references: idbTaskReferences,
    clock,
  });
  projects = new ProjectService({
    ...shared,
    projects: new IdbEntityRepository(db, "projects", options),
    relations: new IdbProjectRelations({
      tasks: taskRows,
      pages: pageRows,
      attachments: attachmentRows,
    }),
  });
});

const newProject = (name = "Renovasi") => projects.create({ name, status: "active" });
const titles = async (...scope: Parameters<TaskService["list"]>) =>
  (await tasks.list(...scope)).map(({ title }) => title);

describe("TaskService", () => {
  it("menaruh task baru di urutan terakhir dan memberi nilai awal", async () => {
    const first = await tasks.create({ title: "  Beli cat " });
    await tasks.create({ title: "Ukur dinding", priority: "high" });

    expect(first).toMatchObject({
      title: "Beli cat",
      status: "todo",
      priority: "medium",
    });
    expect(await titles()).toEqual(["Beli cat", "Ukur dinding"]);
    expect(events[0]).toEqual({ type: "task.saved", id: first.id });
  });

  it("menukar urutan", async () => {
    const [a, , c] = [
      await tasks.create({ title: "A" }),
      await tasks.create({ title: "B" }),
      await tasks.create({ title: "C" }),
    ];

    await tasks.swap(a.id, c.id);

    expect(await titles()).toEqual(["C", "B", "A"]);
  });

  it("mengisi completedAt saat selesai, mempertahankannya, dan menghapusnya", async () => {
    const { id } = await tasks.create({ title: "A" });

    await tasks.update(id, { status: "done" });
    const completed = await tasks.get(id);
    expect(completed?.completedAt).toBeGreaterThan(1000);

    await tasks.update(id, { status: "done", title: "B" });
    expect((await tasks.get(id))?.completedAt).toBe(completed?.completedAt);

    for (const status of ["in_progress", "cancelled"] as const) {
      await tasks.update(id, { status: "done" });
      await tasks.update(id, { status });
      expect(await tasks.get(id)).not.toHaveProperty("completedAt");
    }
  });

  it("mengosongkan field opsional tanpa menyentuh field lain", async () => {
    const { id } = await tasks.create({ title: "A", dueDate: 5, priority: "low" });

    await tasks.update(id, { dueDate: undefined });

    const task = await tasks.get(id);
    expect(task).not.toHaveProperty("dueDate");
    expect(task).toMatchObject({ title: "A", priority: "low" });
  });

  it("menggabungkan perubahan bersamaan pada field yang berbeda", async () => {
    const { id } = await tasks.create({ title: "A" });

    await Promise.all([
      tasks.update(id, { title: "B" }),
      tasks.update(id, { priority: "urgent" }),
    ]);

    expect(await tasks.get(id)).toMatchObject({ title: "B", priority: "urgent", rev: 3 });
  });

  it("menolak judul kosong tanpa mengubah data", async () => {
    const { id } = await tasks.create({ title: "A" });

    await expect(tasks.update(id, { title: "  " })).rejects.toThrow(ValidationError);
    await expect(tasks.create({ title: "" })).rejects.toThrow(ValidationError);
    expect(await titles()).toEqual(["A"]);
  });

  it("menolak menunjuk ke project atau catatan yang sudah tidak ada", async () => {
    const project = await newProject();
    const { id } = await tasks.create({ title: "A" });
    await projects.delete(project.id);

    const projectId = project.id;
    await expect(tasks.create({ title: "B", projectId })).rejects.toThrow(NotFoundError);
    await expect(tasks.update(id, { projectId })).rejects.toThrow(NotFoundError);
    await expect(tasks.update(id, { pageId: projectId })).rejects.toThrow(NotFoundError);
    expect(await titles()).toEqual(["A"]);
  });

  describe("subtask", () => {
    it("mewarisi project parent, juga saat project-nya berubah", async () => {
      const [first, second] = [await newProject(), await newProject("Kebun")];
      const parent = await tasks.create({ title: "Induk", projectId: first.id });
      const child = await tasks.create({
        title: "Anak",
        parentTaskId: parent.id,
        projectId: second.id,
      });
      expect(child.projectId).toBe(first.id);

      events.length = 0;
      await tasks.update(parent.id, { projectId: second.id });
      expect(await titles({ projectId: second.id })).toEqual(["Induk", "Anak"]);
      expect(events.map((event) => "id" in event && event.id)).toEqual([
        parent.id,
        child.id,
      ]);

      await tasks.update(parent.id, { projectId: undefined });
      expect(await tasks.get(child.id)).not.toHaveProperty("projectId");
    });

    it("tidak boleh memiliki project sendiri atau subtask lagi", async () => {
      const project = await newProject();
      const parent = await tasks.create({ title: "Induk" });
      const child = await tasks.create({ title: "Anak", parentTaskId: parent.id });

      await expect(tasks.update(child.id, { projectId: project.id })).rejects.toThrow(
        ValidationError,
      );
      await expect(
        tasks.create({ title: "Cucu", parentTaskId: child.id }),
      ).rejects.toThrow(ValidationError);
    });

    it("terhapus bersama parent dan tidak dapat dibuat setelahnya", async () => {
      const parent = await tasks.create({ title: "Induk" });
      const child = await tasks.create({ title: "Anak", parentTaskId: parent.id });
      await tasks.create({ title: "Lain" });
      events.length = 0;

      await tasks.delete(parent.id);

      expect(await titles()).toEqual(["Lain"]);
      expect(events).toEqual([
        { type: "task.deleted", id: parent.id },
        { type: "task.deleted", id: child.id },
      ]);
      await expect(
        tasks.create({ title: "Telat", parentTaskId: parent.id }),
      ).rejects.toThrow(NotFoundError);
    });

    it("ikut tampil bersama parent yang terkait dengan sebuah catatan", async () => {
      const page = await pageRows.create(newPage());
      const parent = await tasks.create({ title: "Induk", pageId: page.id });
      await tasks.create({ title: "Anak", parentTaskId: parent.id });
      await tasks.create({ title: "Dua", parentTaskId: parent.id, pageId: page.id });
      await tasks.create({ title: "Lain" });

      expect(await titles({ pageId: page.id })).toEqual(["Induk", "Anak", "Dua"]);
    });
  });
});

describe("ProjectService", () => {
  it("mengurutkan menurut nama dan merapikan nama", async () => {
    await newProject("kebun");
    await newProject(" Atap ");
    const zebra = await newProject("Zebra");
    await projects.update(zebra.id, { name: " Acara ", archived: true });

    expect((await projects.list()).map(({ name }) => name)).toEqual([
      "Acara",
      "Atap",
      "kebun",
    ]);
  });

  it("menghapus project hanya melepas task, catatan, dan lampiran", async () => {
    const [project, other] = [await newProject(), await newProject("Kebun")];
    const projectId = project.id;
    const parent = await tasks.create({ title: "Induk", projectId });
    const child = await tasks.create({ title: "Anak", parentTaskId: parent.id });
    const kept = await tasks.create({ title: "Lain", projectId: other.id });
    const page = await pageRows.create(newPage({ projectId }));
    const attachment = await attachmentRows.create({
      workspaceId: WORKSPACE_ID,
      projectId,
      name: "a.png",
      mimeType: "image/png",
      size: 1,
    });
    events.length = 0;

    await projects.delete(projectId);

    expect(await projects.get(projectId)).toBeUndefined();
    for (const { id } of [parent, child]) {
      expect(await tasks.get(id)).not.toHaveProperty("projectId");
    }
    expect((await tasks.get(kept.id))?.projectId).toBe(other.id);
    expect(await attachmentRows.get(attachment.id)).not.toHaveProperty("projectId");
    // `rev` naik agar tab yang sedang mengedit tahu; `updatedAt` tetap karena tidak diedit.
    const { updatedAt } = page;
    const detached = await pageRows.get(page.id);
    expect(detached).toMatchObject({ updatedAt, rev: 2 });
    expect(detached).not.toHaveProperty("projectId");
    expect(events[0]).toEqual({ type: "project.deleted", id: projectId });
    // Urutan task yang dilepas mengikuti ID-nya, yang acak.
    expect(new Set(events.slice(1))).toEqual(
      new Set([
        { type: "task.saved", id: parent.id },
        { type: "task.saved", id: child.id },
        { type: "page.saved", id: page.id },
      ]),
    );
  });

  it("membatalkan seluruh penghapusan bila satu langkah gagal", async () => {
    const project = await newProject();
    const task = await taskRows.create(newTask({ projectId: project.id }));
    vi.spyOn(pageRows, "clearReference").mockRejectedValue(new Error("gagal"));

    await expect(projects.delete(project.id)).rejects.toThrow();

    expect(await projects.get(project.id)).toEqual(project);
    expect(await tasks.get(task.id)).toEqual(task);
  });
});
