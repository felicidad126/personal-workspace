import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { NotFoundError, PersistenceError, ValidationError } from "@/core/errors";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import {
  IdbPageRelations,
  IdbPageRepository,
} from "@/infrastructure/database/repositories/page-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import type { Page } from "@/modules/notes/model/page";
import type { RichTextNode } from "@/modules/notes/model/rich-text";
import { NoteService } from "@/modules/notes/services/note-service";
import { NoteSessions, type NoteSession } from "@/modules/notes/services/note-session";
import { newPage, newTask, openTestDatabase, WORKSPACE_ID } from "./support";

const textDoc = (text: string): RichTextNode => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

let db: Database;
let pages: IdbPageRepository;
let tasks: IdbEntityRepository<"tasks">;
let attachments: IdbEntityRepository<"attachments">;
let published: DomainEvent[];

/** Service dan sesi satu tab. Tab berbeda memakai database yang sama. */
function openTab() {
  const events = createEventBus<DomainEvent>((error) => {
    throw error;
  });
  events.subscribeAll((event) => published.push(event));
  const notes = new NoteService({
    workspaceId: WORKSPACE_ID,
    transactions: new IdbTransactionRunner(db),
    pages,
    relations: new IdbPageRelations(db, pages, tasks, attachments),
    events,
  });
  const onError = vi.fn();
  return { events, notes, sessions: new NoteSessions(notes, events, onError), onError };
}

const open = async (
  tab: ReturnType<typeof openTab>,
  id: string,
): Promise<NoteSession> => {
  const session = await tab.sessions.open(id);
  if (!session) throw new Error("Catatan tidak ditemukan");
  return session;
};

beforeEach(async () => {
  db = await openTestDatabase();
  const onInvalidRecord = vi.fn();
  pages = new IdbPageRepository(db, "pages", { onInvalidRecord });
  tasks = new IdbEntityRepository(db, "tasks", { onInvalidRecord });
  attachments = new IdbEntityRepository(db, "attachments", { onInvalidRecord });
  published = [];
});

describe("NoteService", () => {
  it("membuat catatan kosong dan menerbitkan event setelah tersimpan", async () => {
    const page = await openTab().notes.create();

    expect(page).toMatchObject({ title: "", tags: [], pinned: false, schemaVersion: 1 });
    expect(await pages.get(page.id)).toEqual(page);
    expect(published).toEqual([{ type: "page.saved", id: page.id }]);
  });

  it("mengurutkan daftar dari yang terakhir diubah", async () => {
    let now = 1;
    pages = new IdbPageRepository(db, "pages", {
      clock: () => now++,
      onInvalidRecord: vi.fn(),
    });
    const { notes } = openTab();
    const first = await notes.create({ title: "Satu" });
    await notes.create({ title: "Dua" });
    await notes.update(first.id, { pinned: true });

    expect((await notes.list()).map(({ title }) => title)).toEqual(["Satu", "Dua"]);
  });

  it("menghapus catatan: task dan lampiran dilepas, riwayat ikut terhapus", async () => {
    const { notes } = openTab();
    const page = await notes.create();
    const other = await notes.create();
    const task = await tasks.create(newTask({ pageId: page.id }));
    const attachment = await attachments.create({
      workspaceId: WORKSPACE_ID,
      pageId: page.id,
      name: "a.png",
      mimeType: "image/png",
      size: 1,
    });
    for (const pageId of [page.id, other.id]) {
      await db.put("revisions", {
        id: crypto.randomUUID(),
        workspaceId: WORKSPACE_ID,
        pageId,
        content: page.content,
        createdAt: 1,
      });
    }

    await notes.delete(page.id);

    expect(await pages.get(page.id)).toBeUndefined();
    expect(await tasks.get(task.id)).not.toHaveProperty("pageId");
    expect(await attachments.get(attachment.id)).not.toHaveProperty("pageId");
    const revisions = await db.getAll("revisions");
    expect(revisions.map(({ pageId }) => pageId)).toEqual([other.id]);
    expect(published.slice(-2)).toEqual([
      { type: "page.deleted", id: page.id },
      { type: "task.saved", id: task.id },
    ]);
  });

  it("mengumpulkan rujukan lampiran sampai ke dalam tabel", async () => {
    const { notes } = openTab();
    await notes.create({
      content: {
        type: "doc",
        content: [
          { type: "attachmentFile", attrs: { attachmentId: "a" } },
          {
            type: "table",
            content: [{ type: "attachmentImage", attrs: { attachmentId: "b" } }],
          },
        ],
      },
    });

    expect(await notes.listAttachmentReferences()).toEqual(new Set(["a", "b"]));
  });

  it("menolak menghitung rujukan bila ada catatan yang tidak terbaca", async () => {
    const { notes } = openTab();
    const page = await notes.create();
    await db.put("pages", { ...page, title: 1 } as unknown as Page);

    await expect(notes.listAttachmentReferences()).rejects.toThrow(ValidationError);
  });
});

describe("NoteSession", () => {
  it("menyimpan perubahan yang datang selama penyimpanan berjalan", async () => {
    const tab = openTab();
    const { id } = await pages.create(newPage());
    const session = await open(tab, id);

    session.edit({ title: "A" });
    const flushed = session.flush();
    session.edit({ title: "AB", content: textDoc("isi") });
    await flushed;

    expect(await pages.get(id)).toMatchObject({
      title: "AB",
      content: textDoc("isi"),
      rev: 3,
    });
    expect(session.state).toMatchObject({ status: "saved", page: { rev: 3 } });
  });

  it("mengikuti versi baru dari tab lain bila tidak ada editan", async () => {
    const [here, there] = [openTab(), openTab()];
    const { id } = await pages.create(newPage());
    const session = await open(here, id);

    await there.notes.update(id, { pinned: true });
    here.events.publish({ type: "page.saved", id });
    await vi.waitFor(() => {
      expect(session.state).toMatchObject({ loadedVersion: 1, page: { pinned: true } });
    });
  });

  it("tidak menimpa versi tab lain, dan editannya dapat disimpan sebagai catatan baru", async () => {
    const [here, there] = [openTab(), openTab()];
    const { id } = await pages.create(newPage());
    const [mine, theirs] = [await open(here, id), await open(there, id)];
    theirs.edit({ title: "Versi mereka" });
    await theirs.flush();

    mine.edit({ title: "Versi saya" });
    await expect(mine.flush()).rejects.toThrow();
    expect(mine.state.status).toBe("conflict");
    expect(await pages.get(id)).toMatchObject({ title: "Versi mereka" });

    const copy = await here.sessions.saveAsCopy(mine);
    expect(copy.id).not.toBe(id);
    expect(copy.title).toBe("Versi saya");
    expect(here.sessions.hasUnsavedChanges).toBe(false);
  });

  it("memuat ulang versi terbaru setelah konflik", async () => {
    const [here, there] = [openTab(), openTab()];
    const { id } = await pages.create(newPage());
    const [session, theirs] = [await open(here, id), await open(there, id)];
    theirs.edit({ title: "Baru" });
    await theirs.flush();
    session.edit({ title: "Lama" });
    await session.flush().catch(() => undefined);

    await session.reload();

    expect(session.state).toMatchObject({
      status: "saved",
      loadedVersion: 1,
      page: { title: "Baru" },
    });
  });

  it("menyatukan perubahan di bagian yang berbeda tanpa bertanya", async () => {
    const [here, there] = [openTab(), openTab()];
    const { id } = await pages.create(newPage({ content: textDoc("isi") }));
    const [mine, theirs] = [await open(here, id), await open(there, id)];
    theirs.edit({ title: "Judul mereka", tags: ["a"] });
    await theirs.flush();

    mine.edit({ content: textDoc("isi saya"), tags: ["b"] });
    await mine.flush();

    const merged = {
      title: "Judul mereka",
      tags: ["b", "a"],
      content: textDoc("isi saya"),
    };
    expect(await pages.get(id)).toMatchObject(merged);
    // Editor harus memuat hasilnya, dan editan berikutnya tidak dianggap bentrok lagi.
    expect(mine.state).toMatchObject({ status: "saved", loadedVersion: 1, page: merged });
    mine.edit({ title: "Judul saya" });
    await mine.flush();
    expect(await pages.get(id)).toMatchObject({ title: "Judul saya" });
  });

  it("menandai konflik bila catatan dihapus di tab lain", async () => {
    const [here, there] = [openTab(), openTab()];
    const { id } = await pages.create(newPage());
    const session = await open(here, id);

    await there.notes.delete(id);
    here.events.publish({ type: "page.deleted", id });

    expect(session.state.status).toBe("conflict");
    expect(session.error).toBeInstanceOf(NotFoundError);
  });
});

describe("NoteSessions", () => {
  it("mempertahankan sesi yang gagal disimpan sampai dibuka lagi", async () => {
    const tab = openTab();
    const { id } = await pages.create(newPage());
    const session = await open(tab, id);
    const update = vi
      .spyOn(pages, "update")
      .mockRejectedValueOnce(new PersistenceError("disk rusak"));
    session.edit({ title: "Belum tersimpan" });

    expect(await tab.sessions.flushAll()).toEqual([session]);
    tab.sessions.close(session);
    expect(tab.sessions.hasUnsavedChanges).toBe(true);

    const reopened = await open(tab, id);
    expect(reopened.state.page.title).toBe("Belum tersimpan");
    expect(await tab.sessions.flushAll()).toEqual([]);
    expect(await pages.get(id)).toMatchObject({ title: "Belum tersimpan" });
    update.mockRestore();
  });

  it("menghapus catatan yang sedang diedit tanpa menyimpannya kembali", async () => {
    const tab = openTab();
    const { id } = await pages.create(newPage());
    const session = await open(tab, id);
    session.edit({ title: "Sebentar lagi hilang" });

    await tab.sessions.delete(id);

    expect(await pages.get(id)).toBeUndefined();
    expect(tab.sessions.hasUnsavedChanges).toBe(false);
  });

  it("mengubah penanda lewat sesi yang terbuka agar rev tetap satu jalur", async () => {
    const tab = openTab();
    const { id } = await pages.create(newPage());
    const session = await open(tab, id);
    session.edit({ title: "Baru" });

    await tab.sessions.update(id, { pinned: true });

    expect(await pages.get(id)).toMatchObject({ title: "Baru", pinned: true });
    expect(session.state.status).toBe("saved");
  });
});
