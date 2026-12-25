import { describe, expect, it } from "vitest";
import { applyPatch, today } from "@/core/utilities";
import { buildTaskTree, isOverdue, type Task } from "@/modules/tasks/model/task";

const task = (id: string, parentTaskId?: string) =>
  ({ id, ...(parentTaskId && { parentTaskId }) }) as Task;

describe("buildTaskTree", () => {
  it("menaruh subtask di bawah parent dan mempertahankan urutan", () => {
    const tree = buildTaskTree([task("b1", "b"), task("a"), task("b"), task("b2", "b")]);

    expect(
      tree.map(({ task: { id }, subtasks }) => [id, subtasks.map((s) => s.id)]),
    ).toEqual([
      ["a", []],
      ["b", ["b1", "b2"]],
    ]);
  });

  it("tetap menampilkan subtask yang parent-nya tidak ikut", () => {
    expect(buildTaskTree([task("x", "hilang")])).toEqual([
      { task: task("x", "hilang"), subtasks: [] },
    ]);
  });
});

describe("tanggal", () => {
  it("memakai tanggal di kalender pengguna, bukan tanggal UTC", () => {
    const lateEvening = new Date(2026, 11, 24, 23, 30).getTime();
    const earlyMorning = new Date(2026, 11, 24, 0, 30).getTime();

    expect(today(() => lateEvening)).toBe(Date.UTC(2026, 11, 24));
    expect(today(() => earlyMorning)).toBe(Date.UTC(2026, 11, 24));
  });

  it("menandai terlambat hanya untuk task terbuka yang tenggatnya sudah lewat", () => {
    const now = Date.UTC(2026, 11, 24);
    const yesterday = Date.UTC(2026, 11, 23);

    expect(isOverdue({ status: "todo", dueDate: yesterday }, now)).toBe(true);
    expect(isOverdue({ status: "todo", dueDate: now }, now)).toBe(false);
    expect(isOverdue({ status: "done", dueDate: yesterday }, now)).toBe(false);
    expect(isOverdue({ status: "todo" }, now)).toBe(false);
  });
});

describe("applyPatch", () => {
  it("mengganti, mengosongkan, dan mempertahankan field", () => {
    const target: { a: number; b?: number; c?: number } = { a: 1, b: 2, c: 3 };

    expect(applyPatch(target, { a: 5, b: undefined })).toEqual({ a: 5, c: 3 });
    expect(Object.keys(applyPatch(target, { b: undefined }))).toEqual(["a", "c"]);
    expect(target).toEqual({ a: 1, b: 2, c: 3 });
  });
});
