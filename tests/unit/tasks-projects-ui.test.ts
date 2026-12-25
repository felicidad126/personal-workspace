import { describe, expect, it } from "vitest";
import { validate } from "@/modules/projects/components/project-form";
import {
  filterTasks,
  NO_FILTER,
  NO_PROJECT,
  type TaskFilter,
} from "@/modules/tasks/components/task-filter";
import type { Task, TaskNode } from "@/modules/tasks/model/task";

describe("filterTasks", () => {
  const task = (id: string, fields: Partial<Task> = {}) =>
    ({ id, priority: "medium", ...fields }) as Task;
  const nodes: TaskNode[] = [
    { task: task("bebas"), subtasks: [] },
    { task: task("atap", { projectId: "p1", priority: "high" }), subtasks: [] },
    {
      task: task("cat", { projectId: "p1" }),
      subtasks: [task("kuas", { projectId: "p1", priority: "urgent" })],
    },
  ];
  const ids = (filter: Partial<TaskFilter>) =>
    filterTasks(nodes, { ...NO_FILTER, ...filter }).map((node) => node.task.id);

  it("menyaring menurut project, tanpa project, dan prioritas", () => {
    expect(ids({})).toEqual(["bebas", "atap", "cat"]);
    expect(ids({ project: "p1" })).toEqual(["atap", "cat"]);
    expect(ids({ project: NO_PROJECT })).toEqual(["bebas"]);
    expect(ids({ project: "p1", priority: "high" })).toEqual(["atap"]);
  });

  it("menampilkan induk bila hanya subtugasnya yang cocok", () => {
    expect(ids({ priority: "urgent" })).toEqual(["cat"]);
  });
});

describe("validate", () => {
  const dates = (startDate?: number, dueDate?: number) => ({
    name: "Kebun",
    startDate,
    dueDate,
  });

  it("menerima tanggal yang kosong, sama, atau berurutan", () => {
    for (const values of [dates(), dates(5), dates(undefined, 5), dates(5, 5)]) {
      expect(validate(values)).toEqual({});
    }
  });

  it("menolak nama kosong dan tenggat sebelum tanggal mulai", () => {
    const problems = validate({ ...dates(5, 4), name: "" });
    expect(Object.keys(problems)).toEqual(["name", "dueDate"]);
  });
});
