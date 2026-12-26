import { beforeEach, describe, expect, it, vi } from "vitest";
import { InputError, NotFoundError } from "@/core/errors";
import { createEventBus, type DomainEvent } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import {
  IdbPageRelations,
  IdbPageRepository,
} from "@/infrastructure/database/repositories/page-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { NoteDirectory } from "@/modules/notes/services/note-directory";
import { NoteService } from "@/modules/notes/services/note-service";
import { NoteSessions } from "@/modules/notes/services/note-session";
import { newTask, openTestDatabase, WORKSPACE_ID } from "./support";

let db: Database;
let pages: IdbPageRepository;
let tasks: IdbEntityRepository<"tasks">;
let notes: NoteService;
let sessions: NoteSessions;
let directory: NoteDirectory;
let published: DomainEvent[];
let now: number;

beforeEach(async () => {
  db = await openTestDatabase();
  now = 1000;
  published = [];
  const clock = () => now++;
  const onError = (error: unknown) => {
    throw error;
  };
  const options = { clock, onInvalidRecord: vi.fn() };
  pages = new IdbPageRepository(db, "pages", options);
  tasks = new IdbEntityRepository(db, "tasks", options);
  const attachments = new IdbEntityRepository(db, "attachments", options);
  const events = createEventBus<DomainEvent>(onError);
  events.subscribeAll((event) => published.push(event));
  notes = new NoteService({
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    pages,
    relations: new IdbPageRelations(db, pages, tasks, attachments),
    events,
    clock,
  });
  sessions = new NoteSessions(notes, events, onError);
  directory = new NoteDirectory(notes, events, onError);
});

const add = async (title: string, parentId?: string): Promise<string> =>
  (await notes.create({ title, ...(parentId && { parentId }) })).id;

/** Susunan yang tersimpan, misalnya `["Rumah", ["Dapur"], "Kerja"]`. */
type Outline = (string | Outline)[];
async function outline(archived = false): Promise<Outline> {
  const fresh = new NoteDirectory(
    notes,
    createEventBus<DomainEvent>(() => undefined),
    vi.fn(),
  );
  await fresh.load();
  const tree = fresh.tree(archived);
  const level = (id?: string): Outline =>
    tree.childrenOf(id).flatMap((page) => {
      const inner = level(page.id);
      return inner.length > 0 ? [page.title, inner] : [page.title];
    });
  return level();
}

describe("memindahkan halaman", () => {
  it("menaruh halaman baru di urutan terakhir di dalam induknya", async () => {
    const home = await add("Rumah");
    await add("Dapur", home);
    await add("Kerja");
    await add("Teras", home);

    expect(await outline()).toEqual(["Rumah", ["Dapur", "Teras"], "Kerja"]);
  });

  it("membawa isinya, tanpa mengubah waktu suntingan terakhir", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur", home);
    await add("Cat", kitchen);
    const work = await add("Kerja");
    const before = await pages.get(kitchen);

    await notes.move(kitchen, { parentId: work });

    expect(await outline()).toEqual(["Rumah", "Kerja", ["Dapur", ["Cat"]]]);
    const moved = await pages.get(kitchen);
    expect(moved).toMatchObject({
      updatedAt: before?.updatedAt,
      rev: (before?.rev ?? 0) + 1,
    });

    await notes.move(kitchen, { parentId: undefined });
    expect(await outline()).toEqual(["Rumah", "Kerja", "Dapur", ["Cat"]]);
    expect(await pages.get(kitchen)).not.toHaveProperty("parentId");
  });

  it("mengurutkan di antara saudaranya", async () => {
    const [a, , c] = [await add("A"), await add("B"), await add("C")];

    await notes.move(c, { parentId: undefined, before: a });
    expect(await outline()).toEqual(["C", "A", "B"]);

    await notes.move(a, { parentId: undefined });
    expect(await outline()).toEqual(["C", "B", "A"]);
  });

  it("memberi nomor baru bila tidak ada tempat di antara dua saudara", async () => {
    const [a, b, c] = [await add("A"), await add("B"), await add("C")];
    for (const id of [a, b]) {
      await pages.annotate(id, { position: 5 }, undefined as never);
    }
    const [first, second] = a < b ? [a, b] : [b, a];
    published.length = 0;

    await notes.move(c, { parentId: undefined, before: second });

    const stored = await Promise.all([first, c, second].map((id) => pages.get(id)));
    expect(stored.map((page) => page?.position)).toEqual([5, 6, 7]);
    expect(published).toHaveLength(3);
  });

  it("menolak masuk ke dalam dirinya sendiri, dan tidak mengubah apa pun", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur", home);
    const paint = await add("Cat", kitchen);

    for (const parentId of [home, kitchen, paint]) {
      await expect(notes.move(home, { parentId })).rejects.toThrow(InputError);
    }
    const missing = crypto.randomUUID();
    await expect(notes.move(home, { parentId: missing })).rejects.toThrow(NotFoundError);
    await expect(notes.move(missing, { parentId: home })).rejects.toThrow(NotFoundError);
    expect(await outline()).toEqual(["Rumah", ["Dapur", ["Cat"]]]);
  });
});

describe("mengarsipkan halaman", () => {
  it("membawa isinya ke arsip dan kembali lagi", async () => {
    const home = await add("Rumah");
    await add("Cat", await add("Dapur", home));
    await add("Kerja");

    await sessions.update(home, { archived: true });
    expect(await outline()).toEqual(["Kerja"]);
    expect(await outline(true)).toEqual(["Rumah", ["Dapur", ["Cat"]]]);

    await sessions.update(home, { archived: false });
    expect(await outline()).toEqual(["Rumah", ["Dapur", ["Cat"]], "Kerja"]);
  });

  it("menyimpan dulu tulisan di catatan yang sedang terbuka", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur", home);
    const session = await sessions.open(home);
    session?.edit({ title: "Rumah baru" });

    await sessions.update(home, { archived: true });

    expect(await pages.get(home)).toMatchObject({ title: "Rumah baru", archived: true });
    expect(await pages.get(kitchen)).toMatchObject({ archived: true });
    await expect.poll(() => session?.state.page.archived).toBe(true);
  });

  it("membiarkan halaman yang sudah lebih dulu diarsipkan sendiri", async () => {
    const home = await add("Rumah");
    const old = await add("Lama", home);
    await add("Dapur", home);
    await notes.update(old, { archived: true });

    await notes.delete(home);

    expect(await outline()).toEqual([]);
    expect(await outline(true)).toEqual(["Lama"]);
    expect(await pages.get(old)).not.toHaveProperty("parentId");
  });
});

describe("menghapus halaman", () => {
  it("menghapus semua isinya dan melepas tugasnya", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur", home);
    const paint = await add("Cat", kitchen);
    await add("Kerja");
    const task = await tasks.create(newTask({ pageId: paint }));
    published.length = 0;

    await notes.delete(home);

    expect(await outline()).toEqual(["Kerja"]);
    expect(await tasks.get(task.id)).not.toHaveProperty("pageId");
    expect(published).toEqual([
      ...[home, kitchen, paint].map((id) => ({ type: "page.deleted", id })),
      { type: "task.saved", id: task.id },
    ]);
  });

  it("tidak menghidupkan lagi halaman di dalamnya yang sedang disunting", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur", home);
    const session = await sessions.open(kitchen);
    session?.edit({ title: "Dapur baru" });

    await sessions.delete(home, [kitchen]);
    await session?.flush();

    expect(await outline()).toEqual([]);
  });
});

describe("NoteDirectory", () => {
  it("mengikuti pemindahan, pengarsipan, dan penghapusan", async () => {
    const home = await add("Rumah");
    const kitchen = await add("Dapur");
    await directory.load();

    await notes.move(kitchen, { parentId: home });
    await expect.poll(() => directory.pathOf(kitchen)).toBe("Rumah");

    await notes.update(home, { archived: true });
    await expect.poll(() => directory.tree().roots).toEqual([]);
    expect(directory.pathOf(kitchen)).toBe("Rumah");

    await notes.delete(home);
    expect(directory.get(kitchen)).toBeUndefined();
  });
});
