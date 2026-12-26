import { describe, expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import type { Page } from "@/modules/notes/model/page";
import { NoteDirectory } from "@/modules/notes/services/note-directory";
import type { NoteService } from "@/modules/notes/services/note-service";

type Entry = Pick<Page, "id" | "title" | "tags" | "archived" | "createdAt" | "rev">;

const entry = (id: string, overrides: Partial<Entry> = {}): Entry => ({
  id,
  title: id,
  tags: [],
  archived: false,
  createdAt: 1,
  rev: 1,
  ...overrides,
});

async function setUp(...initial: Entry[]) {
  const stored = new Map(initial.map((page) => [page.id, page]));
  const notes = {
    // Dua potongan, seperti saat catatannya banyak.
    batches: vi.fn(async function* () {
      await Promise.resolve();
      const pages = [...stored.values()];
      yield pages.slice(0, 1);
      yield pages.slice(1);
    }),
    get: vi.fn((id: string) => Promise.resolve(stored.get(id))),
  };
  const onError = vi.fn();
  const events = createEventBus<DomainEvent>(onError);
  const directory = new NoteDirectory(notes as unknown as NoteService, events, onError);
  const listener = vi.fn();
  directory.subscribe(listener);
  await directory.load();
  listener.mockClear();
  return { stored, notes, events, directory, listener, onError };
}

describe("NoteDirectory", () => {
  it("memberi judul pengganti untuk catatan tanpa judul", async () => {
    const { directory } = await setUp(entry("a", { title: "" }));

    expect(directory.title("a")).toBe("Tanpa judul");
    expect(directory.title("tidak-ada")).toBeUndefined();
  });

  it("mengumpulkan tag tanpa duplikat, berurutan", async () => {
    const { directory } = await setUp(
      entry("a", { tags: ["rumah", "cat"] }),
      entry("b", { tags: ["cat", "arsip"], archived: true }),
    );

    expect(directory.tags()).toEqual(["arsip", "cat", "rumah"]);
  });

  it("mencari judul tanpa membedakan huruf besar, tanpa arsip", async () => {
    const { directory } = await setUp(
      entry("a", { title: "Rencana Dapur" }),
      entry("b", { title: "dapur lama", archived: true }),
      entry("c", { title: "Belanja" }),
    );

    expect(directory.search(" DAPUR ")).toEqual([{ id: "a", title: "Rencana Dapur" }]);
    expect(directory.search("")).toHaveLength(2);
  });

  it("mengikuti catatan yang disimpan dan dihapus", async () => {
    const { stored, events, directory, listener } = await setUp(entry("a"));

    stored.set("a", entry("a", { title: "Baru" }));
    events.publish({ type: "page.saved", id: "a" });
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledOnce();
    });
    expect(directory.title("a")).toBe("Baru");

    events.publish({ type: "page.deleted", id: "a" });
    expect(directory.title("a")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("melaporkan catatan yang gagal dibaca", async () => {
    const { notes, events, onError } = await setUp(entry("a"));
    const failure = new Error("uji");
    notes.get.mockRejectedValueOnce(failure);

    events.publish({ type: "page.saved", id: "a" });

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(failure);
    });
  });

  it("hanya membaca semuanya sekali", async () => {
    const { notes, directory } = await setUp(entry("a"), entry("b"));

    await directory.load();

    expect(notes.batches).toHaveBeenCalledOnce();
    expect(directory.isLoaded).toBe(true);
  });

  it("tidak mengabari pelanggan bila hanya isi catatannya yang berubah", async () => {
    const { stored, notes, events, listener } = await setUp(entry("a"));

    stored.set("a", entry("a", { rev: 2 }));
    events.publish({ type: "page.saved", id: "a" });
    await vi.waitFor(() => {
      expect(notes.get).toHaveBeenCalledOnce();
    });
    await Promise.resolve();

    expect(listener).not.toHaveBeenCalled();
  });

  it("mengabaikan versi lama, dan catatan yang dihapus selama memuat", async () => {
    const stored = [entry("a"), entry("b", { title: "Lama" }), entry("c")];
    const events = createEventBus<DomainEvent>(vi.fn());
    const newer = entry("b", { title: "Baru", rev: 2 });
    const notes = {
      batches: async function* () {
        yield [stored[0]];
        events.publish({ type: "page.deleted", id: "a" });
        events.publish({ type: "page.deleted", id: "c" });
        events.publish({ type: "page.saved", id: "b" });
        await Promise.resolve();
        await Promise.resolve();
        yield stored.slice(1);
      },
      get: () => Promise.resolve(newer),
    };
    const directory = new NoteDirectory(notes as unknown as NoteService, events, vi.fn());

    await directory.load();

    expect(["a", "b", "c"].map((id) => directory.title(id))).toEqual([
      undefined,
      "Baru",
      undefined,
    ]);
  });
});
