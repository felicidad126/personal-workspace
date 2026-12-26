import { describe, expect, it } from "vitest";
import {
  parseMetadata,
  planPages,
  resolvePath,
  type PageDetails,
} from "@/modules/notes/model/import-plan";

/** Rencana sebagai daftar "induk > halaman". */
const plan = (paths: string[], metadata?: ReadonlyMap<string, PageDetails>) =>
  planPages(paths, "Arsip", metadata).map(({ name, parent, path }) =>
    [parent && `${parent.name} >`, name, path ? "" : "(tanpa file)"]
      .filter(Boolean)
      .join(" "),
  );

describe("planPages", () => {
  it("menempatkan isi folder di dalam halaman yang bernama sama", () => {
    expect(plan(["A/B/C.md", "A.md", "A/B.md"])).toEqual(["A", "A > B", "B > C"]);
  });

  it("membuat halaman untuk folder tanpa file dan untuk banyak halaman teratas", () => {
    expect(plan(["Kerja/Rapat.md", "Kerja/Rapat/Senin.html", "Resep.md"])).toEqual([
      "Arsip (tanpa file)",
      "Arsip > Kerja (tanpa file)",
      "Kerja > Rapat",
      "Rapat > Senin",
      "Arsip > Resep",
    ]);
  });

  it("mengurutkan menurut nama, dengan angka sebagai angka", () => {
    expect(plan(["X/10 b.md", "X/9 a.md", "X/2 c.md"]).slice(1)).toEqual([
      "X > 2 c",
      "X > 9 a",
      "X > 10 b",
    ]);
  });

  it("mengikuti urutan Docmost, yang membedakan huruf besar dan kecil", () => {
    const metadata = parseMetadata(
      JSON.stringify({
        pages: {
          "X.md": { position: "a0" },
          "X/Satu%20%26%20dua.md": {
            position: "a0",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
          "X/Awal.md": { position: "Zz", createdAt: "kapan-kapan" },
        },
      }),
    );
    expect(metadata.get("X/Satu & dua.md")).toEqual({
      position: "a0",
      createdAt: Date.UTC(2026, 0, 1),
      updatedAt: undefined,
    });
    expect(metadata.get("X/Awal.md")?.createdAt).toBeUndefined();
    const paths = ["X.md", "X/Satu & dua.md", "X/Awal.md", "X/files/1/lampiran.md"];
    expect(plan(paths, metadata)).toEqual(["X", "X > Awal", "X > Satu & dua"]);
  });

  it("mengabaikan berkas sistem dan lampiran Markdown", () => {
    const paths = [
      "__MACOSX/A.md",
      ".git/B.md",
      "A.md",
      "files/1/lampiran.md",
      "foto.png",
    ];
    expect(plan(paths)).toEqual(["A"]);
    expect(plan(["foto.png"])).toEqual([]);
  });

  it("menyimpan kedua halaman yang berbeda hanya pada jenis filenya", () => {
    expect(plan(["A.md", "A.html"]).sort()).toEqual([
      "Arsip (tanpa file)",
      "Arsip > A",
      "Arsip > A",
    ]);
  });

  it.each(["", "[]", "{", '{"pages":{"A.md":3}}'])(
    "menerima keterangan rusak %j",
    (source) => {
      expect(parseMetadata(source).size).toBe(0);
    },
  );
});

describe("resolvePath", () => {
  it.each([
    ["A.md", "A/B%20c.md", "A/B c.md"],
    ["A/B & c.md", "../files/1/x%20(1).png?v=2#atas", "files/1/x (1).png"],
    ["A/#1.md", "files/x.pdf", "A/files/x.pdf"],
    ["A/B.md", "../../../etc/passwd", "etc/passwd"],
    ["A.md", "/api/files/1/x.png", "api/files/1/x.png"],
    ["A.md", "100%.png", "100%.png"],
    ["A.md", "https://contoh.id/x.md", undefined],
    ["A.md", "//contoh.id/x.md", undefined],
    ["A.md", "javascript:alert(1)", undefined],
    ["A.md", "#judul", undefined],
  ])("dari %s ke %s", (from, href, expected) => {
    expect(resolvePath(from, href)).toBe(expected);
  });
});
