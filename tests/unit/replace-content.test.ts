// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttachmentService } from "@/modules/attachments";
import { NoteEditor, type EditorActions } from "@/modules/notes/components/editor";
import { followBlock, type Block } from "@/modules/notes/components/editor/blocks";
import type { RichTextNode } from "@/modules/notes/model/rich-text";
import type { NoteDirectory } from "@/modules/notes/services/note-directory";

const p = (text = ""): RichTextNode => ({
  type: "paragraph",
  ...(text && { content: [{ type: "text", text }] }),
});
const doc = (...texts: string[]): RichTextNode => ({
  type: "doc",
  content: texts.map(p),
});

let editor: NoteEditor | undefined;
afterEach(() => editor?.destroy());

function edit(content: RichTextNode) {
  const onChange = vi.fn();
  editor = new NoteEditor({
    host: document.createElement("div"),
    pageId: crypto.randomUUID(),
    content,
    // Isi di sini hanya paragraf, jadi ketiganya tidak pernah dipakai.
    attachments: undefined as unknown as AttachmentService,
    directory: undefined as unknown as NoteDirectory,
    actions: undefined as unknown as EditorActions,
    onChange,
    onTransaction: () => undefined,
    onToolbarShortcut: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  return { editor, onChange };
}

/** Isi editor dengan `|` di posisi kursor. */
const withCursor = ({ tiptap }: NoteEditor): string => {
  const { doc: current, selection } = tiptap.state;
  const before = current.textBetween(0, selection.from, "/");
  return `${before}|${current.textBetween(selection.from, current.content.size, "/")}`;
};

describe("blok yang menunya sedang terbuka", () => {
  /** Teks blok "dua" setelah isinya diganti, atau `undefined` bila tidak lagi diikuti. */
  const follow = (next: RichTextNode): string | undefined => {
    const { editor: view } = edit(doc("satu", "dua", "tiga"));
    const node = view.tiptap.state.doc.child(1);
    const followed: (Block | undefined)[] = [];
    view.tiptap.on("transaction", ({ transaction: { doc: current, mapping } }) => {
      const block = followBlock({ pos: 6, node }, current, mapping);
      if (block) expect(current.nodeAt(block.pos)).toBe(block.node);
      followed.push(block);
    });
    view.replaceContent(next);
    expect(followed).toHaveLength(1);
    return followed[0]?.node.textContent;
  };

  it("diikuti ke letaknya yang baru", () => {
    expect(follow(doc("baru", "sekali", "satu", "dua", "tiga"))).toBe("dua");
    expect(follow(doc("dua", "tiga"))).toBe("dua");
    expect(follow(doc("satu", "dua", "di antara", "tiga"))).toBe("dua");
    expect(follow(doc("satu", "dua lagi", "tiga"))).toBe("dua lagi");
  });

  it("dilepas bila dihapus, bukan diganti blok lain", () => {
    expect(follow(doc("satu", "tiga"))).toBeUndefined();
    expect(follow(doc("satu"))).toBeUndefined();
  });
});

describe("mengganti isi editor", () => {
  it("mempertahankan kursor bila yang berubah ada di sekelilingnya", () => {
    const { editor: view, onChange } = edit(doc("satu", "dua", "tiga"));
    // Kursor di tengah "dua": 6 untuk paragraf pertama, 1 untuk pembukanya, 2 huruf.
    view.tiptap.commands.setTextSelection(9);
    expect(withCursor(view)).toBe("satu/du|a/tiga");
    view.replaceContent(doc("satu sekali", "sisipan", "dua", "tiga", "empat"));
    expect(withCursor(view)).toBe("satu sekali/sisipan/du|a/tiga/empat");
    expect(view.tiptap.getJSON()).toEqual(
      doc("satu sekali", "sisipan", "dua", "tiga", "empat"),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("mempertahankan kursor bila paragraf yang sama bertambah di tempat lain", () => {
    const { editor: view } = edit(doc("belanja cat"));
    view.tiptap.commands.setTextSelection(4);
    view.replaceContent(doc("belanja cat tembok"));
    expect(withCursor(view)).toBe("bel|anja cat tembok");
  });

  it("tidak mengembalikan perubahan dari tempat lain saat undo", () => {
    const { editor: view } = edit(doc("satu", "dua"));
    view.tiptap.commands.insertContentAt(5, "!");
    view.replaceContent(doc("satu!", "dua", "tiga"));
    view.tiptap.commands.undo();
    expect(view.tiptap.getJSON()).toEqual(doc("satu", "dua", "tiga"));
  });

  it("selalu menghasilkan isi yang diminta", () => {
    let seed = 3;
    const next = (max: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % max;
    };
    const random = () =>
      doc(...Array.from({ length: 1 + next(6) }, () => "aab b".slice(0, 1 + next(5))));
    const { editor: view } = edit(random());
    for (let round = 0; round < 150; round += 1) {
      const content = random();
      view.replaceContent(content);
      expect(view.tiptap.getJSON()).toEqual(content);
    }
  });

  it("menolak isi yang tidak dikenal tanpa mengubah editor", () => {
    const { editor: view } = edit(doc("satu"));
    const unknown = { type: "doc", content: [{ type: "asing" }] };
    expect(() => {
      view.replaceContent(unknown);
    }).toThrow("skema editor");
    expect(view.tiptap.getJSON()).toEqual(doc("satu"));
  });
});
