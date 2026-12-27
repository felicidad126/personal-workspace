// @vitest-environment happy-dom
import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { walkNodes, type RichTextNode } from "@/modules/notes/model/rich-text";
import {
  exportHtml,
  exportMarkdown,
  importHtml,
  importMarkdown,
  type ExportReferences,
} from "@/modules/notes/services/document-converter";
import { baseExtensions } from "@/modules/notes/services/document-schema";

const NOTHING: ExportReferences = {
  pageTitle: () => undefined,
  attachment: () => undefined,
};
const doc = (...content: RichTextNode[]): RichTextNode => ({ type: "doc", content });
const text = (value: string, ...marks: string[]): RichTextNode => ({
  type: "text",
  ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
  text: value,
});
const p = (...content: RichTextNode[]): RichTextNode => ({ type: "paragraph", content });
const item = (...content: RichTextNode[]): RichTextNode => ({
  type: "listItem",
  content,
});
const task = (checked: boolean, ...content: RichTextNode[]): RichTextNode => ({
  type: "taskItem",
  attrs: { checked },
  content,
});
const details = (summary: string, ...content: RichTextNode[]): RichTextNode => ({
  type: "details",
  content: [
    { type: "detailsSummary", content: [text(summary)] },
    { type: "detailsContent", content },
  ],
});
const cell = (type: string, ...content: RichTextNode[]): RichTextNode => ({
  type,
  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
  content,
});
const row = (...content: RichTextNode[]): RichTextNode => ({ type: "tableRow", content });

describe("ekspor lalu impor Markdown", () => {
  it.each<[string, RichTextNode[]]>([
    ["karakter khusus", [p(text("2 * 3 _x_ [a](b) `c` <b>x</b> & &amp; \\ ~~z~~ | #"))]],
    ["teks mirip judul", [p(text("# bukan judul"))]],
    ["teks mirip daftar bernomor", [p(text("1. bukan daftar"))]],
    ["teks mirip butir", [p(text("- satu")), p(text("+ dua")), p(text("* tiga"))]],
    ["teks mirip kutipan dan garis", [p(text("> kutip")), p(text("---"))]],
    [
      "gaya teks",
      [
        p(
          text("a", "bold"),
          text(" "),
          text("b", "italic"),
          text(" "),
          text("c", "strike"),
        ),
      ],
    ],
    ["kode dengan backtick", [p(text("a ` b", "code"))]],
    [
      "blok kode berisi pagar",
      [
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [text("const a = 1;\n```\n\n````")],
        },
      ],
    ],
    [
      "daftar bertingkat",
      [
        {
          type: "bulletList",
          content: [
            item(p(text("satu")), {
              type: "orderedList",
              attrs: { start: 9, type: null },
              content: [item(p(text("a"))), item(p(text("b")))],
            }),
            item(p(text("dua"))),
          ],
        },
      ],
    ],
    [
      "checklist bertingkat",
      [
        {
          type: "taskList",
          content: [
            task(true, p(text("beli "), text("cat", "bold")), {
              type: "taskList",
              content: [task(false, p(text("[x] putih"))), task(true, p(text("abu")))],
            }),
            task(false, p(text("pasang <b>")), {
              type: "bulletList",
              content: [item(p(text("[ ] butir biasa")))],
            }),
            task(false, { type: "paragraph" }),
          ],
        },
      ],
    ],
    [
      "blok lipat, juga di dalam blok lipat dan daftar",
      [
        details(
          "Ukuran <2 m> & lainnya",
          p(text("isi", "bold")),
          { type: "bulletList", content: [item(p(text("satu")))] },
          details("Lebih dalam", p(text("a")), p(text("b"))),
        ),
        {
          type: "bulletList",
          content: [item(p(text("butir")), details("Di daftar", p(text("c"))))],
        },
        p(text("penutup")),
      ],
    ],
    [
      "kutipan dua paragraf",
      [{ type: "blockquote", content: [p(text("a")), p(text("b"))] }],
    ],
    ["ganti baris", [p(text("a"), { type: "hardBreak" }, text("b"))]],
    [
      "tabel",
      [
        {
          type: "table",
          content: [
            row(cell("tableHeader", p(text("A|a"))), cell("tableHeader", p(text("B")))),
            row(
              cell("tableCell", p(text("x"), { type: "hardBreak" }, text("y", "bold"))),
              cell("tableCell", { type: "paragraph" }),
            ),
          ],
        },
      ],
    ],
  ])("mempertahankan %s", (_, content) => {
    const source = exportMarkdown("Judul # 1", doc(...content), NOTHING);
    const imported = importMarkdown(source);

    expect(imported.title, source).toBe("Judul # 1");
    expect(imported.content, source).toEqual(doc(...content));
  });

  it("mempertahankan URL yang memuat tanda kurung", () => {
    const link = (href: string): RichTextNode => ({
      type: "text",
      text: "situs",
      marks: [{ type: "link", attrs: { href } }],
    });
    const href = "https://contoh.id/x_(y)?q=1";
    const imported = importMarkdown(exportMarkdown("", doc(p(link(href))), NOTHING));

    expect(imported.content.content?.[0]?.content?.[0]?.marks?.[0]?.attrs?.href).toBe(
      href,
    );
  });
});

describe("ekspor", () => {
  const references: ExportReferences = {
    pageTitle: (id) => (id === "p1" ? "Rencana <2027>" : undefined),
    attachment: (id) =>
      id === "a1" ? { name: "foto.png", src: "data:image/png;base64,AA==" } : undefined,
  };
  const content = doc(
    p(text("Lihat "), { type: "pageLink", attrs: { pageId: "p1" } }),
    { type: "attachmentImage", attrs: { attachmentId: "a1", alt: "Pantai" } },
    { type: "attachmentFile", attrs: { attachmentId: "hilang" } },
  );

  it("mengganti node khusus dengan padanan Markdown", () => {
    expect(exportMarkdown("Catatan", content, references)).toBe(
      "# Catatan\n\nLihat Rencana <2027>\n\n![Pantai](data:image/png;base64,AA==)\n\n(lampiran tidak ditemukan)\n",
    );
  });

  it("menghasilkan dokumen HTML utuh dengan teks ter-escape", () => {
    const html = exportHtml("A & B", content, references);

    expect(html).toMatch(/^<!doctype html>\n<html lang="id">/);
    expect(html).toContain("<title>A &amp; B</title>");
    expect(html).toContain("<h1>A &amp; B</h1>");
    expect(html).toContain("Rencana &lt;2027&gt;");
    expect(html).toContain('<img src="data:image/png;base64,AA==" alt="Pantai">');
  });
});

describe("impor", () => {
  const importedText = (node: RichTextNode): string =>
    (node.text ?? "") + (node.content ?? []).map(importedText).join("");

  it.each([
    ["HTML", importHtml],
    ["Markdown", importMarkdown],
  ])("hanya menyisakan isi yang dikenal skema dari %s", (_, importFile) => {
    const { content } = importFile(
      `<p onclick="x()">aman<script>jahat()</script><style>p{}</style>
      <a href="javascript:jahat()">klik</a>
      <svg><text>vektor</text></svg></p>`,
    );

    const json = JSON.stringify(content);
    expect(json).not.toMatch(/jahat|onclick|vektor|javascript/);
    expect(importedText(content)).toMatch(/aman\s*klik/);
  });

  it("menjadikan gambar luar sebagai tautan dan membuang sumber lain", () => {
    const { content } = importMarkdown(
      "![Peta](https://contoh.id/peta.png) ![Lokal](foto.png)",
    );

    expect(content.content?.[0]?.content).toMatchObject([
      {
        text: "Peta",
        marks: [{ type: "link", attrs: { href: "https://contoh.id/peta.png" } }],
      },
      { text: " Lokal" },
    ]);
  });

  it("mengubah kotak centang di awal butir menjadi checklist", () => {
    const { content } = importHtml(
      `<ul><li><input type=checkbox checked> beres</li>
      <li><label><input type=checkbox> <b>belum</b></label><div>catatan</div></li></ul>
      <p><input type=checkbox checked>bukan daftar</p>`,
    );

    expect(content).toEqual(
      doc(
        {
          type: "taskList",
          content: [
            task(true, p(text("beres"))),
            task(false, p(text("belum", "bold")), p(text("catatan"))),
          ],
        },
        p(text("☑ bukan daftar")),
      ),
    );
  });

  it("menjadikan judul tingkat 4 sampai 6 sebagai judul tingkat 3", () => {
    const { content } = importMarkdown("#### Satu `dua`\n\n###### Tiga");

    expect(content).toEqual(
      doc(
        {
          type: "heading",
          attrs: { level: 3 },
          content: [text("Satu "), text("dua", "code")],
        },
        { type: "heading", attrs: { level: 3 }, content: [text("Tiga")] },
      ),
    );
  });

  /** Tulisan tebal ditandai kurung siku agar mudah dibaca. */
  const strongIn = (source: string): string =>
    (importMarkdown(source).content.content?.[0]?.content ?? [])
      .map(({ text: value = "", marks }) =>
        marks?.some(({ type }) => type === "bold") ? `[${value}]` : value,
      )
      .join("");

  it.each([
    ["**PIC (**@budi**) sejak Mei**", "[PIC (]@budi[) sejak Mei]"],
    ["**PIC saat ini (**@budi**)** punya akses", "[PIC saat ini (]@budi[)] punya akses"],
    ["**Cadangan:** @Budi Santoso**.** Lalu", "[Cadangan:] @Budi Santoso[.] Lalu"],
    ["**A (**@b**) c (**@d**) e**", "[A (]@b[) c (@d) e]"],
  ])("melanjutkan tulisan tebal yang diputus sebutan orang: %s", (source, expected) => {
    expect(strongIn(source)).toBe(expected);
  });

  it.each([
    ["Rp5.000**, lalu Rp3.000**.", "Rp5.000**, lalu Rp3.000**."],
    ["f(**kwargs), g(**opts)", "f(**kwargs), g(**opts)"],
    ["**Catatan** 5** dan 3**.", "[Catatan] 5** dan 3**."],
    ["**a** b**, _c** d_", "[a] b**, c** d"],
  ])("membiarkan `**` yang bukan tulisan tebal: %s", (source, expected) => {
    expect(strongIn(source)).toBe(expected);
  });

  it("membagi daftar yang sebagian butirnya bercentang", () => {
    const { content } = importMarkdown("- biasa\n- [X] beres\n- [x](https://a.id)\n");

    expect(content.content?.map(({ type }) => type)).toEqual([
      "bulletList",
      "taskList",
      "bulletList",
    ]);
  });

  it("menerima blok lipat tanpa judul atau tanpa isi", () => {
    const { content } = importHtml(
      "<details open>isi</details><details><summary>Judul</summary></details>",
    );

    expect(content).toEqual(
      doc(
        {
          type: "details",
          content: [
            { type: "detailsSummary" },
            { type: "detailsContent", content: [p(text("isi"))] },
          ],
        },
        details("Judul", { type: "paragraph" }),
      ),
    );
  });

  it("membaca lagi checklist dan blok lipat dari ekspor HTML", () => {
    const content = doc(
      {
        type: "taskList",
        content: [task(true, p(text("a"))), task(false, p(text("b")))],
      },
      details("Judul", p(text("isi"))),
    );

    expect(importHtml(exportHtml("A", content, NOTHING)).content).toEqual(content);
  });

  it("mengambil judul dari heading pertama, lalu dari <title>", () => {
    expect(importMarkdown("# Satu\n\nisi").title).toBe("Satu");
    expect(importHtml("<title>Dua</title><p>isi</p>").title).toBe("Dua");
    expect(importMarkdown("isi").title).toBe("");
  });

  it("menerima file kosong", () => {
    expect(importMarkdown("").content).toEqual(doc({ type: "paragraph" }));
  });
});

describe("isi berbahaya", () => {
  const link = (href: string): RichTextNode =>
    doc(p({ type: "text", text: "klik", marks: [{ type: "link", attrs: { href } }] }));
  const cellsOf = (html: string) =>
    [...walkNodes(importHtml(html).content)].filter(({ type }) =>
      type.startsWith("tableC"),
    );

  it.each(["colspan", "rowspan"])(
    "membatasi %s yang akan membuat editor macet",
    (name) => {
      const [first] = cellsOf(`<table><tr><td ${name}="10000000">x</td></tr></table>`);
      expect(first?.attrs?.[name]).toBe(100);

      const [invalid] = cellsOf(`<table><tr><td ${name}="-3">x</td></tr></table>`);
      expect(invalid?.attrs?.[name]).toBe(1);
    },
  );

  it("menolak sel raksasa yang tidak berasal dari impor", () => {
    const giant = { ...cell("tableCell", p()), attrs: { colspan: 1e9, rowspan: 1 } };
    const document = doc({ type: "table", content: [row(giant)] });

    expect(() => {
      getSchema(baseExtensions()).nodeFromJSON(document).check();
    }).toThrow("colspan");
  });

  it("mengabaikan target, rel, dan class tautan dari luar", () => {
    const { content } = importHtml(
      '<p><a href="https://contoh.id" target="_self" rel="opener" class="toast">x</a></p>',
    );
    const [mark] = content.content?.[0]?.content?.[0]?.marks ?? [];

    expect(mark?.attrs).toEqual({ href: "https://contoh.id", title: null });
    expect(exportHtml("", content, NOTHING)).toContain(
      '<a target="_blank" rel="noopener noreferrer" href="https://contoh.id">x</a>',
    );
  });

  it("melepas tautan yang dapat menjalankan kode saat diekspor", () => {
    const content = link("javascript:alert(1)");

    expect(exportMarkdown("J", content, NOTHING)).toBe("# J\n\nklik\n");
    expect(exportHtml("", content, NOTHING)).toContain("<p>klik</p>");
  });

  it("tidak mengeluarkan HTML dari alamat tautan atau bahasa kode", () => {
    const attack = "\n\n<img src=x onerror=alert(1)>";
    const code: RichTextNode = {
      type: "codeBlock",
      attrs: { language: `js${attack}` },
      content: [text("1")],
    };

    expect(exportMarkdown("J", link(`https://contoh.id/${attack}`), NOTHING)).toBe(
      "# J\n\n[klik](https://contoh.id/%3Cimg%20src=x%20onerror=alert\\(1\\)%3E)\n",
    );
    expect(exportMarkdown("J", doc(code), NOTHING)).toBe("# J\n\n```js\n1\n```\n");
  });
});
