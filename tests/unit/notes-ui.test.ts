import { getSchema } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { cleanUpAttachmentsDaily } from "@/app/maintenance";
import { filterNotes } from "@/modules/notes/components/notes-page";
import { NOTE_TEMPLATES } from "@/modules/notes/model/note-template";
import { baseExtensions } from "@/modules/notes/services/document-schema";

describe("template catatan", () => {
  it.each(NOTE_TEMPLATES)("$label sesuai skema editor", ({ create }) => {
    const { content, title } = create(new Date(2026, 0, 5));
    getSchema(baseExtensions()).nodeFromJSON(content).check();
    expect(title).toContain("5 Januari 2026");
  });
});

describe("filterNotes", () => {
  const note = (id: string, flags: { pinned?: boolean; archived?: boolean } = {}) => ({
    id,
    pinned: false,
    archived: false,
    tags: [id],
    ...flags,
  });
  const notes = [
    note("a"),
    note("b", { pinned: true }),
    note("c", { archived: true, pinned: true }),
  ];
  const ids = (view: "active" | "pinned" | "archived", tag = "") =>
    filterNotes(notes, { view, tag }).map(({ id }) => id);

  it("mendahulukan yang disematkan dan memisahkan arsip", () => {
    expect(ids("active")).toEqual(["b", "a"]);
    expect(ids("pinned")).toEqual(["b"]);
    expect(ids("archived")).toEqual(["c"]);
    expect(ids("active", "a")).toEqual(["a"]);
  });
});

describe("cleanUpAttachmentsDaily", () => {
  const HOUR = 60 * 60 * 1000;

  it("berjalan paling sering sekali sehari dan mencoba lagi setelah gagal", async () => {
    const values = new Map<string, unknown>();
    const metadata = {
      get: (key: string) => Promise.resolve(values.get(key)),
      set: (key: string, value: unknown) => {
        values.set(key, value);
        return Promise.resolve();
      },
    };
    const collectGarbage = vi.fn(() => Promise.resolve({ count: 0, bytes: 0 }));
    const runAt = (now: number) =>
      cleanUpAttachmentsDaily({ collectGarbage }, metadata as never, () => now);

    collectGarbage.mockRejectedValueOnce(new Error("gagal"));
    await expect(runAt(100 * HOUR)).rejects.toThrow("gagal");
    await runAt(101 * HOUR);
    await runAt(124 * HOUR);
    expect(collectGarbage).toHaveBeenCalledTimes(2);

    await runAt(125 * HOUR);
    expect(collectGarbage).toHaveBeenCalledTimes(3);
  });
});
