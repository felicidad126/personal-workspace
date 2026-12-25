import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  NotFoundError,
  PersistenceError,
  StaleWriteError,
  ValidationError,
} from "@/core/errors";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import type { EntityStoreName } from "@/infrastructure/database/schema";
import { newPage, newProject, newTask, openTestDatabase } from "./support";

const onInvalidRecord = vi.fn<(error: ValidationError) => void>();
let db: Database;
let now: number;

const repository = <S extends EntityStoreName>(store: S) =>
  new IdbEntityRepository(db, store, { clock: () => now, onInvalidRecord });

beforeEach(async () => {
  onInvalidRecord.mockReset();
  now = 1_000;
  db = await openTestDatabase();
});

describe("create dan get", () => {
  it("mengisi field yang dikelola repository", async () => {
    const projects = repository("projects");

    const created = await projects.create(newProject({ name: "Taman" }));

    expect(created).toMatchObject({
      name: "Taman",
      createdAt: 1_000,
      updatedAt: 1_000,
      rev: 1,
    });
    expect(await projects.get(created.id)).toEqual(created);
  });

  it("memakai ID dari pemanggil dan menolak ID yang sudah ada", async () => {
    const projects = repository("projects");
    const id = crypto.randomUUID();
    await projects.create({ ...newProject({ name: "Pertama" }), id });

    await expect(projects.create({ ...newProject(), id })).rejects.toBeInstanceOf(
      PersistenceError,
    );
    expect(await projects.get(id)).toMatchObject({ name: "Pertama" });
  });

  it("menolak data yang tidak valid tanpa menyimpan apa pun", async () => {
    const projects = repository("projects");

    await expect(projects.create(newProject({ name: "" }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await projects.list()).toEqual([]);
  });

  it("mengembalikan undefined untuk ID yang tidak ada", async () => {
    expect(await repository("projects").get(crypto.randomUUID())).toBeUndefined();
  });

  it("mempertahankan isi dokumen note secara utuh", async () => {
    const pages = repository("pages");
    const content = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { align: "left" },
          content: [{ type: "text", text: "Halo", marks: [{ type: "bold" }] }],
          fieldBaru: 1,
        },
      ],
    };

    const { id } = await pages.create(newPage({ content }));

    expect((await pages.get(id))?.content).toEqual(content);
  });
});

describe("update", () => {
  it("menaikkan rev dan updatedAt, serta menjaga createdAt", async () => {
    const projects = repository("projects");
    const created = await projects.create(newProject());
    now = 2_000;

    const updated = await projects.update({ ...created, name: "Baru", createdAt: 5 });

    expect(updated).toEqual({ ...created, name: "Baru", updatedAt: 2_000, rev: 2 });
    expect(await projects.get(created.id)).toEqual(updated);
  });

  it("menghapus field opsional yang dihilangkan", async () => {
    const tasks = repository("tasks");
    const created = await tasks.create(newTask({ dueDate: 86_400_000 }));

    const { dueDate, ...withoutDueDate } = created;
    await tasks.update(withoutDueDate);

    expect(dueDate).toBe(86_400_000);
    expect(await tasks.get(created.id)).not.toHaveProperty("dueDate");
  });

  it("menolak write dengan rev usang dan mempertahankan data terbaru", async () => {
    const projects = repository("projects");
    const created = await projects.create(newProject());
    await projects.update({ ...created, name: "Dari tab A" });

    const stale = projects.update({ ...created, name: "Dari tab B" });

    await expect(stale).rejects.toBeInstanceOf(StaleWriteError);
    await expect(stale).rejects.toMatchObject({ expectedRev: 1, actualRev: 2 });
    expect(await projects.get(created.id)).toMatchObject({ name: "Dari tab A", rev: 2 });
  });

  it("hanya meloloskan satu dari dua update bersamaan", async () => {
    const projects = repository("projects");
    const created = await projects.create(newProject());

    const results = await Promise.allSettled([
      projects.update({ ...created, name: "A" }),
      projects.update({ ...created, name: "B" }),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(await projects.get(created.id)).toMatchObject({ name: "A", rev: 2 });
  });

  it("tidak menghidupkan kembali entity yang sudah dihapus", async () => {
    const projects = repository("projects");
    const created = await projects.create(newProject());
    await projects.delete(created.id);

    await expect(projects.update(created)).rejects.toBeInstanceOf(NotFoundError);
    expect(await projects.list()).toEqual([]);
  });
});

describe("delete", () => {
  it("menghapus entity dan aman diulang", async () => {
    const projects = repository("projects");
    const { id } = await projects.create(newProject());

    await projects.delete(id);
    await projects.delete(id);

    expect(await projects.get(id)).toBeUndefined();
  });
});

describe("listByIndex", () => {
  it("menemukan task milik satu project", async () => {
    const tasks = repository("tasks");
    const projectId = crypto.randomUUID();
    const owned = await tasks.create(newTask({ projectId }));
    await tasks.create(newTask({ projectId: crypto.randomUUID() }));
    await tasks.create(newTask());

    expect(await tasks.listByIndex("byProject", projectId)).toEqual([owned]);
  });

  it("mendukung rentang dan melewati record tanpa field tersebut", async () => {
    const tasks = repository("tasks");
    for (const dueDate of [300, 100, 200]) await tasks.create(newTask({ dueDate }));
    await tasks.create(newTask());

    const due = await tasks.listByIndex("byDueDate", IDBKeyRange.upperBound(200));

    expect(due.map((task) => task.dueDate)).toEqual([100, 200]);
  });

  it("menemukan note lewat salah satu tag", async () => {
    const pages = repository("pages");
    const tagged = await pages.create(newPage({ tags: ["kerja", "rapat"] }));
    await pages.create(newPage({ tags: ["rumah"] }));

    expect(await pages.listByIndex("byTag", "rapat")).toEqual([tagged]);
  });
});

describe("record rusak di database", () => {
  it("dilewati dan dilaporkan saat membaca daftar, ditolak saat dibaca langsung", async () => {
    const projects = repository("projects");
    const valid = await projects.create(newProject());
    const broken = { ...valid, id: crypto.randomUUID(), status: "tidak-dikenal" };
    await db.put("projects", broken as never);

    expect(await projects.list()).toEqual([valid]);
    expect(onInvalidRecord).toHaveBeenCalledExactlyOnceWith(expect.any(ValidationError));
    await expect(projects.get(broken.id)).rejects.toBeInstanceOf(ValidationError);
  });
});
