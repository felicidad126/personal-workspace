import { describe, expect, it } from "vitest";
import { DAY_MS } from "@/core/utilities";
import { describeProgress } from "@/modules/dashboard/components/dashboard-sections";
import { buildAgenda } from "@/modules/tasks/model/agenda";
import type { Task } from "@/modules/tasks/model/task";

const TODAY = Date.UTC(2026, 11, 24);

/** `due` adalah jumlah hari dari hari ini. */
const task = (id: string, due: number | undefined, fields: Partial<Task> = {}) =>
  ({
    id,
    status: "todo",
    priority: "medium",
    position: 0,
    ...(due !== undefined && { dueDate: TODAY + due * DAY_MS }),
    ...fields,
  }) as Task;

const agendaIds = (tasks: Task[], days?: number) => {
  const { overdue, today, upcoming } = buildAgenda(tasks, TODAY, days);
  const ids = (group: Task[]) => group.map(({ id }) => id);
  return { overdue: ids(overdue), today: ids(today), upcoming: ids(upcoming) };
};

describe("buildAgenda", () => {
  it("membagi menurut tenggat, sampai tujuh hari setelah hari ini", () => {
    const tasks = [
      task("kemarin", -1),
      task("hari ini", 0),
      task("besok", 1),
      task("hari ke-7", 7),
      task("hari ke-8", 8),
      task("tanpa tenggat", undefined),
    ];

    expect(agendaIds(tasks)).toEqual({
      overdue: ["kemarin"],
      today: ["hari ini"],
      upcoming: ["besok", "hari ke-7"],
    });
    expect(agendaIds(tasks, 1).upcoming).toEqual(["besok"]);
  });

  it("hanya memuat tugas yang masih terbuka", () => {
    const tasks = (["todo", "in_progress", "done", "cancelled"] as const).flatMap(
      (status) => [-1, 0, 1].map((due) => task(status, due, { status })),
    );

    const open = ["todo", "in_progress"];
    expect(agendaIds(tasks)).toEqual({ overdue: open, today: open, upcoming: open });
  });

  it("mengurutkan menurut tenggat, prioritas, lalu posisi", () => {
    const tasks = [
      task("lusa", 2, { priority: "urgent" }),
      task("rendah", 1, { priority: "low" }),
      task("sedang kedua", 1, { position: 2 }),
      task("sedang pertama", 1, { position: 1 }),
      task("tinggi", 1, { priority: "high", position: 9 }),
      task("mendesak", 1, { priority: "urgent", position: 9 }),
    ];

    expect(agendaIds(tasks).upcoming).toEqual([
      "mendesak",
      "tinggi",
      "sedang pertama",
      "sedang kedua",
      "rendah",
      "lusa",
    ]);
  });

  it("memuat subtugas yang punya tenggat sendiri", () => {
    const tasks = [
      task("induk", undefined),
      task("bertenggat", 0, { parentTaskId: "induk" }),
      task("tanpa tenggat", undefined, { parentTaskId: "induk" }),
    ];

    expect(agendaIds(tasks).today).toEqual(["bertenggat"]);
  });

  it("tidak mengubah urutan daftar asalnya", () => {
    const tasks = [task("b", 0, { position: 2 }), task("a", 0, { position: 1 })];
    buildAgenda(tasks, TODAY);
    expect(tasks.map(({ id }) => id)).toEqual(["b", "a"]);
  });
});

describe("describeProgress", () => {
  it("membedakan project kosong, berjalan, dan selesai", () => {
    expect(describeProgress(0, 0)).toBe("Belum ada tugas");
    expect(describeProgress(3, 8)).toBe("3 dari 8 tugas belum selesai");
    expect(describeProgress(0, 8)).toBe("Semua tugas selesai (8)");
  });
});
