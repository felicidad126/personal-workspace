import { describe, expect, it } from "vitest";
import { isSameJson, mergeJson } from "@/core/utilities";
import { mergeDocuments } from "@/modules/notes/model/merge-documents";
import type { RichTextNode } from "@/modules/notes/model/rich-text";

describe("mergeJson", () => {
  it("mempertahankan perubahan dari kedua sisi, termasuk field yang dihapus", () => {
    const base = { title: "a", due: 1, project: "p", nested: { x: 1, y: 1 } };
    const local = { title: "b", due: 1, project: "p", nested: { x: 2, y: 1 } };
    const remote = { title: "a", due: 2, nested: { x: 1, y: 3 } };
    for (const prefer of ["local", "remote"] as const) {
      expect(mergeJson(base, local, remote, prefer)).toEqual({
        title: "b",
        due: 2,
        nested: { x: 2, y: 3 },
      });
    }
  });

  it("memakai sisi yang diutamakan bila keduanya mengubah nilai yang sama", () => {
    expect(mergeJson("a", "b", "c", "local")).toBe("b");
    expect(mergeJson("a", "b", "c", "remote")).toBe("c");
    expect(mergeJson({ v: 1 }, {}, { v: 2 }, "local")).toEqual({});
  });

  it("menggabungkan daftar ber-ID: tambah, ubah, dan hapus", () => {
    const base = [
      { id: "1", name: "A" },
      { id: "2", name: "B" },
      { id: "3", name: "C" },
    ];
    const local = [
      { id: "1", name: "A!" },
      { id: "2", name: "B" },
      { id: "3", name: "C" },
      { id: "4", name: "D" },
    ];
    const remote = [
      { id: "3", name: "C" },
      { id: "1", name: "A" },
      { id: "5", name: "E" },
    ];
    expect(mergeJson(base, local, remote, "remote")).toEqual([
      { id: "3", name: "C" },
      { id: "1", name: "A!" },
      { id: "5", name: "E" },
      { id: "4", name: "D" },
    ]);
  });

  it("menggabungkan daftar teks, tetapi tidak daftar yang itemnya kembar", () => {
    const merge = (base: string[], local: string[], remote: string[]) =>
      mergeJson(base, local, remote, "remote");
    expect(merge(["a", "b"], ["a", "b", "c"], ["b", "d"])).toEqual(["b", "d", "c"]);
    expect(merge(["a"], ["a", "a"], ["b"])).toEqual(["b"]);
  });

  it("tidak menganggap urutan key maupun undefined sebagai perbedaan", () => {
    expect(
      isSameJson({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1, d: undefined }),
    ).toBe(true);
    expect(isSameJson({ a: 1 }, { a: 1, b: null })).toBe(false);
    expect(isSameJson([1, 2], [2, 1])).toBe(false);
    expect(isSameJson([], {})).toBe(false);
  });
});

const p = (text?: string): RichTextNode => ({
  type: "paragraph",
  ...(text && { content: [{ type: "text", text }] }),
});
const doc = (...content: RichTextNode[]): RichTextNode => ({ type: "doc", content });
const texts = (...items: string[]) => doc(...items.map((text) => p(text)));
const list = (...items: string[]): RichTextNode => ({
  type: "bulletList",
  content: items.map((text) => ({ type: "listItem", content: [p(text)] })),
});

describe("mergeDocuments", () => {
  it("menggabungkan suntingan di paragraf yang berbeda", () => {
    expect(
      mergeDocuments(
        texts("a", "b", "c", "d"),
        texts("a!", "b", "sisipan", "c", "d"),
        texts("a", "b", "c", "akhir"),
      ),
    ).toEqual(texts("a!", "b", "sisipan", "c", "akhir"));
  });

  it("menyimpan kedua tambahan di tempat yang sama, juga pada catatan kosong", () => {
    expect(mergeDocuments(texts("a"), texts("a", "lokal"), texts("a", "server"))).toEqual(
      texts("a", "server", "lokal"),
    );
    expect(mergeDocuments(doc(p()), texts("lokal"), texts("server"))).toEqual(
      texts("server", "lokal"),
    );
    expect(
      mergeDocuments(doc(list("a")), doc(list("a", "lokal")), doc(list("a", "server"))),
    ).toEqual(doc(list("a", "server", "lokal")));
  });

  it("menerima penghapusan bila sisi lain tidak mengubahnya", () => {
    expect(
      mergeDocuments(texts("a", "b", "c"), texts("a", "c"), texts("a", "b", "c", "d")),
    ).toEqual(texts("a", "c", "d"));
  });

  it("menggabungkan baris bersebelahan yang masing-masing diubah satu sisi", () => {
    const base = texts("Tepung", "Gula", "Telur");
    expect(
      mergeDocuments(
        base,
        texts("Tepung terigu", "Gula", "Telur 3"),
        texts("Tepung", "Gula pasir", "Telur"),
      ),
    ).toEqual(texts("Tepung terigu", "Gula pasir", "Telur 3"));
    // Sisi lain sekaligus menyisipkan, menghapus, atau memecah baris di sebelahnya.
    expect(
      mergeDocuments(
        base,
        texts("Tepung", "Garam", "Gula", "Telur"),
        texts("Tepung", "Gula pasir", "Telur 3"),
      ),
    ).toEqual(texts("Tepung", "Garam", "Gula pasir", "Telur 3"));
    expect(
      mergeDocuments(
        base,
        texts("Gula", "Telur"),
        texts("Tepung", "Gula pasir", "Telur"),
      ),
    ).toEqual(texts("Gula pasir", "Telur"));
    expect(
      mergeDocuments(
        texts("satu dua", "tiga"),
        texts("satu", "dua", "tiga"),
        texts("satu dua", "tiga empat"),
      ),
    ).toEqual(texts("satu", "dua", "tiga empat"));
    expect(
      mergeDocuments(
        doc(list("a", "b")),
        doc(list("a", "b lokal")),
        doc(list("a server", "b")),
      ),
    ).toEqual(doc(list("a server", "b lokal")));
  });

  it("menggabungkan centang dan suntingan di butir yang sama maupun berbeda", () => {
    const tasks = (...items: [string, boolean][]) =>
      doc({
        type: "taskList",
        content: items.map(([text, checked]) => ({
          type: "taskItem",
          attrs: { checked },
          content: [p(text)],
        })),
      });
    expect(
      mergeDocuments(
        tasks(["cat", false], ["kuas", false], ["rol", true]),
        tasks(["cat", true], ["kuas", false], ["rol", true]),
        tasks(["cat putih", false], ["kuas", true], ["rol", true]),
      ),
    ).toEqual(tasks(["cat putih", true], ["kuas", true], ["rol", true]));
  });

  it("menggabungkan judul dan isi blok lipat, tetapi tidak atribut yang bertentangan", () => {
    const details = (summary: string, ...content: RichTextNode[]) =>
      doc({
        type: "details",
        content: [
          { type: "detailsSummary", content: [{ type: "text", text: summary }] },
          { type: "detailsContent", content },
        ],
      });
    expect(
      mergeDocuments(
        details("Judul", p("a"), p("b")),
        details("Judul baru", p("a"), p("b")),
        details("Judul", p("a"), p("b2")),
      ),
    ).toEqual(details("Judul baru", p("a"), p("b2")));

    const numbered = (start: number, text: string) =>
      doc({ ...list(text), type: "orderedList", attrs: { start } });
    expect(
      mergeDocuments(numbered(1, "a"), numbered(2, "a"), numbered(3, "a")),
    ).toBeUndefined();
  });

  it("menolak bila paragraf yang sama diubah, atau diubah di satu sisi dan dihapus di sisi lain", () => {
    expect(
      mergeDocuments(texts("a", "b"), texts("a", "b1"), texts("a", "b2")),
    ).toBeUndefined();
    expect(mergeDocuments(texts("a", "b"), texts("a", "b1"), texts("a"))).toBeUndefined();
    expect(
      mergeDocuments(doc(list("a")), doc(list("a1")), doc(list("a2"))),
    ).toBeUndefined();
  });

  it("tidak pernah menghilangkan tulisan baru dari salah satu sisi", () => {
    let seed = 7;
    const next = (max: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % max;
    };
    let merges = 0;
    for (let round = 0; round < 400; round += 1) {
      const base = Array.from({ length: next(7) }, () => `s${next(4)}`);
      const edit = (side: string) => {
        const items = [...base];
        const added: string[] = [];
        for (let step = 0; step <= next(3); step += 1) {
          const text = `${side}${step}`;
          const index = next(items.length + 1);
          const kind = next(3);
          if (kind === 0) items.splice(index, 1);
          else {
            items.splice(index, kind === 1 ? 1 : 0, text);
            added.push(text);
          }
        }
        return { items, added: added.filter((text) => items.includes(text)) };
      };
      const [local, remote] = [edit("l"), edit("r")];
      const merged = mergeDocuments(
        texts(...base),
        texts(...local.items),
        texts(...remote.items),
      );
      if (!merged) continue;
      merges += 1;
      const result = JSON.stringify(merged);
      for (const text of [...local.added, ...remote.added])
        expect(result).toContain(`"${text}"`);
    }
    expect(merges).toBeGreaterThan(100);
  });
});
