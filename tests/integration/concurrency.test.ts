import { describe, expect, it } from "vitest";
import { createEventBus, type DomainEvent, type EventBus } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import {
  IdbPageRelations,
  IdbPageRepository,
} from "@/infrastructure/database/repositories/page-repository";
import {
  idbTaskReferences,
  IdbTaskRepository,
} from "@/infrastructure/database/repositories/task-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { plainTextOf, type RichTextNode } from "@/modules/notes/model/rich-text";
import { NoteService } from "@/modules/notes/services/note-service";
import { NoteSessions, type NoteSession } from "@/modules/notes/services/note-session";
import type { TaskPriority } from "@/modules/tasks/model/task";
import { TaskService, type TaskChanges } from "@/modules/tasks/services/task-service";
import { openTestDatabase, WORKSPACE_ID } from "./support";

const SEEDS = [1, 2, 3, 4, 5];

/** Acak tetapi dapat diulang, agar kegagalan dapat diselidiki dengan benih yang sama. */
function createRandom(seed: number) {
  let state = seed;
  const next = (max: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9;
    return ((state ^ (state >>> 13)) >>> 0) % max;
  };
  const pick = <T>(items: readonly [T, ...T[]]): T =>
    items[next(items.length)] ?? items[0];
  return { next, pick };
}

const onError = (error: unknown) => {
  throw error;
};

/** Dua tab memakai koneksi database dan service masing-masing. */
function openTab(db: Database) {
  const events = createEventBus<DomainEvent>(onError);
  const options = { onInvalidRecord: onError };
  const pages = new IdbPageRepository(db, "pages", options);
  const tasks = new IdbTaskRepository(db, "tasks", options);
  const shared = {
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    events,
  };
  const notes = new NoteService({
    ...shared,
    pages,
    relations: new IdbPageRelations(
      db,
      pages,
      tasks,
      new IdbEntityRepository(db, "attachments", options),
    ),
  });
  return {
    events,
    notes,
    sessions: new NoteSessions(notes, events, onError),
    tasks: new TaskService({ ...shared, tasks, references: idbTaskReferences }),
  };
}
type Tab = ReturnType<typeof openTab>;

/** Seperti `connectTabs`: event sampai di tab lain sesudahnya, dan tidak dipantulkan lagi. */
function connect(tabs: readonly [Tab, Tab]): void {
  const received = new WeakSet<DomainEvent>();
  const relay = (from: EventBus<DomainEvent>, to: EventBus<DomainEvent>) => {
    from.subscribeAll((event) => {
      if (received.has(event)) return;
      const copy = { ...event };
      received.add(copy);
      queueMicrotask(() => {
        to.publish(copy);
      });
    });
  };
  relay(tabs[0].events, tabs[1].events);
  relay(tabs[1].events, tabs[0].events);
}

async function openTabs(): Promise<[Tab, Tab]> {
  const name = `test-${crypto.randomUUID()}`;
  const tabs: [Tab, Tab] = [
    openTab(await openTestDatabase({ name })),
    openTab(await openTestDatabase({ name })),
  ];
  connect(tabs);
  return tabs;
}

const append = (content: RichTextNode, text: string): RichTextNode => ({
  ...content,
  content: [
    ...(content.content ?? []),
    { type: "paragraph", content: [{ type: "text", text }] },
  ],
});

/** Mengubah paragraf pertama, yang juga diubah tab lain. */
const extend = (content: RichTextNode, text: string): RichTextNode => {
  const [first, ...rest] = content.content ?? [];
  const words = first ? plainTextOf(first) : "";
  return {
    ...content,
    content: [...(append(EMPTY, words + text).content ?? []), ...rest],
  };
};
const EMPTY: RichTextNode = { type: "doc", content: [] };

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("dua tab yang menyimpan bersamaan", () => {
  it.each(SEEDS)(
    "tidak pernah kehilangan ketikan di catatan (benih %i)",
    async (seed) => {
      const random = createRandom(seed);
      const tabs = await openTabs();
      const { id } = await tabs[0].notes.create({ title: "Bersama" });
      const typed: string[] = [];
      let conflicts = 0;

      /** Yang dilakukan pengguna saat melihat konflik: menyimpan versinya sebagai catatan baru. */
      const settle = async (tab: Tab, session: NoteSession): Promise<void> => {
        if (session.state.status !== "conflict") return;
        conflicts += 1;
        await tab.sessions.saveAsCopy(session);
      };
      const sessionOf = async (tab: Tab): Promise<NoteSession> => {
        const session = await tab.sessions.open(id);
        if (!session) throw new Error("Catatan hilang");
        return session;
      };

      for (let step = 0; step < 60; step += 1) {
        const tab = random.pick(tabs);
        const session = await sessionOf(tab);
        const word = `kata${step}.`;
        typed.push(word);
        const change = random.next(3) === 0 ? extend : append;
        session.edit({ content: change(session.state.page.content, word) });
        const saving =
          random.next(3) > 0 ? session.flush().catch(() => undefined) : undefined;
        if (random.next(2) === 0) await saving;
        if (random.next(3) === 0) await pause();
        await settle(tab, session);
      }
      for (const tab of tabs) {
        const session = await sessionOf(tab);
        await session.flush().catch(() => undefined);
        await settle(tab, session);
      }

      const saved = (await tabs[0].notes.list()).map(({ content }) =>
        plainTextOf(content),
      );
      expect(typed.filter((word) => !saved.some((text) => text.includes(word)))).toEqual(
        [],
      );
      // Tanpa benturan, test ini tidak menguji apa pun.
      expect(conflicts).toBeGreaterThan(0);
    },
  );

  it.each(SEEDS)("menggabungkan perubahan field tugas (benih %i)", async (seed) => {
    const random = createRandom(seed);
    const tabs = await openTabs();
    const { id } = await tabs[0].tasks.create({ title: "Bersama" });
    const expected: TaskChanges = {};
    const updates: Promise<void>[] = [];

    for (let step = 0; step < 80; step += 1) {
      const tab = random.next(2);
      const priorities: [TaskPriority, ...TaskPriority[]] = ["low", "medium", "high"];
      const changes: TaskChanges =
        tab === 0
          ? { title: `Judul ${step}` }
          : random.pick([
              { priority: random.pick(priorities) },
              { description: `Uraian ${step}` },
            ]);
      Object.assign(expected, changes);
      updates.push((tabs[tab] ?? tabs[0]).tasks.update(id, changes));
      if (random.next(4) === 0) await pause();
    }
    await Promise.all(updates);

    expect(await tabs[1].tasks.get(id)).toMatchObject({ ...expected, rev: 81 });
  });
});
