import { beforeEach, describe, expect, it } from "vitest";
import { PersistenceError, StaleWriteError } from "@/core/errors";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { newProject, newTask, openTestDatabase } from "./support";

const onInvalidRecord = (error: unknown) => {
  throw error;
};

let transactions: IdbTransactionRunner;
let projects: IdbEntityRepository<"projects">;
let tasks: IdbEntityRepository<"tasks">;

beforeEach(async () => {
  const db = await openTestDatabase();
  transactions = new IdbTransactionRunner(db);
  projects = new IdbEntityRepository(db, "projects", { onInvalidRecord });
  tasks = new IdbEntityRepository(db, "tasks", { onInvalidRecord });
});

describe("IdbTransactionRunner", () => {
  it("menyimpan perubahan beberapa store bersama-sama", async () => {
    const task = await transactions.run(["projects", "tasks"], async (tx) => {
      const project = await projects.create(newProject(), tx);
      return tasks.create(newTask({ projectId: project.id }), tx);
    });

    expect(await tasks.list()).toEqual([task]);
    expect((await projects.list()).map((project) => project.id)).toEqual([
      task.projectId,
    ]);
  });

  it("membatalkan semua store bila gagal di tengah", async () => {
    const project = await projects.create(newProject());
    const task = await tasks.create(newTask({ projectId: project.id }));

    const attempt = transactions.run(["projects", "tasks"], async (tx) => {
      await tasks.update({ ...task, title: "Berubah" }, tx);
      await projects.delete(project.id, tx);
      throw new Error("gagal di tengah");
    });

    await expect(attempt).rejects.toMatchObject({
      cause: { message: "gagal di tengah" },
    });
    expect(await projects.list()).toEqual([project]);
    expect(await tasks.list()).toEqual([task]);
  });

  it("membatalkan semua store bila satu update ternyata usang", async () => {
    const task = await tasks.create(newTask());
    await tasks.update({ ...task, title: "Versi terbaru" });

    const attempt = transactions.run(["projects", "tasks"], async (tx) => {
      await projects.create(newProject(), tx);
      await tasks.update({ ...task, title: "Versi usang" }, tx);
    });

    await expect(attempt).rejects.toBeInstanceOf(StaleWriteError);
    expect(await projects.list()).toEqual([]);
    expect(await tasks.get(task.id)).toMatchObject({ title: "Versi terbaru" });
  });

  it("melaporkan kegagalan bila transaksi tertutup karena menunggu hal lain", async () => {
    const attempt = transactions.run(["projects"], async (tx) => {
      await projects.create(newProject(), tx);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await projects.create(newProject(), tx);
    });

    await expect(attempt).rejects.toBeInstanceOf(PersistenceError);
  });

  it("menolak store yang tidak didaftarkan pada transaksi", async () => {
    const attempt = transactions.run(["projects"], (tx) => tasks.create(newTask(), tx));

    await expect(attempt).rejects.toBeInstanceOf(PersistenceError);
    expect(await tasks.list()).toEqual([]);
  });
});
