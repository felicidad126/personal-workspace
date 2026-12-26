import type { Node as DocumentNode } from "@tiptap/pm/model";
import {
  defaultMarkdownSerializer,
  MarkdownSerializer,
  type MarkdownSerializerState,
} from "prosemirror-markdown";

// Paketnya mengetik keduanya sebagai kamus terbuka; nama yang dipakai di sini pasti ada.
const { nodes, marks } = defaultMarkdownSerializer as unknown as {
  nodes: Record<
    | "blockquote"
    | "hard_break"
    | "heading"
    | "horizontal_rule"
    | "list_item"
    | "paragraph"
    | "text",
    MarkdownSerializer["nodes"][string]
  >;
  marks: Record<"code" | "em" | "link" | "strong", MarkdownSerializer["marks"][string]>;
};

/**
 * Bawaan `prosemirror-markdown` dengan nama node Tiptap, ditambah checklist, blok lipat,
 * tabel, dan coretan.
 */
export const markdownSerializer = new MarkdownSerializer(
  {
    paragraph: nodes.paragraph,
    text: nodes.text,
    heading: nodes.heading,
    blockquote: nodes.blockquote,
    bulletList: (state, node) => {
      state.renderList(node, "  ", () => "- ");
    },
    listItem: nodes.list_item,
    taskList: (state, node) => {
      state.renderList(node, "  ", () => "- ");
    },
    taskItem: (state, node) => {
      state.write(node.attrs.checked ? "[x] " : "[ ] ");
      state.renderContent(node);
    },
    // Baris kosong membuat isinya tetap dibaca sebagai Markdown, bukan HTML.
    details: (state, node) => {
      state.write("<details>\n");
      state.renderContent(node);
      state.write("</details>");
      state.closeBlock(node);
    },
    detailsSummary: (state, node) => {
      state.write(`<summary>${escapeHtml(node.textContent)}</summary>`);
      state.closeBlock(node);
    },
    detailsContent: (state, node) => {
      state.renderContent(node);
    },
    horizontalRule: nodes.horizontal_rule,
    hardBreak: nodes.hard_break,
    orderedList: (state, node) => {
      const start = (node.attrs.start as number | null) ?? 1;
      // Tanpa baris kosong, daftar yang tidak mulai dari 1 menyatu dengan paragraf di atasnya.
      if (start !== 1) state.write("");
      const width = String(start + node.childCount - 1).length;
      state.renderList(node, " ".repeat(width + 2), (index) => {
        const number = String(start + index);
        return `${" ".repeat(width - number.length)}${number}. `;
      });
    },
    codeBlock: (state, node) => {
      const longest = Math.max(
        2,
        ...(node.textContent.match(/`+/g) ?? []).map((run) => run.length),
      );
      const fence = "`".repeat(longest + 1);
      state.write(`${fence}${(node.attrs.language as string | null) ?? ""}\n`);
      state.text(node.textContent, false);
      state.ensureNewLine();
      state.write(fence);
      state.closeBlock(node);
    },
    image: (state, node) => {
      const { src, alt } = node.attrs as { src: string; alt: string };
      state.write(`![${state.esc(alt)}](${src})`);
      state.closeBlock(node);
    },
    table: writeTable,
  },
  {
    bold: marks.strong,
    italic: marks.em,
    code: marks.code,
    link: marks.link,
    strike: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true },
  },
  // Teks yang akan terbaca sebagai tag HTML atau entitas.
  { escapeExtraCharacters: /<(?=[a-z/!?])|&(?=#?\w+;)/gi },
);

/**
 * Tabel GFM: baris pertama selalu menjadi judul, dan setiap sel satu baris. Blok di dalam
 * sel dipisahkan dengan `<br>`.
 */
function writeTable(state: MarkdownSerializerState, table: DocumentNode): void {
  const rows: string[][] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      cells.push(cellText(cell));
      const span = (cell.attrs.colspan as number | undefined) ?? 1;
      for (let extra = 1; extra < span; extra++) cells.push("");
    });
    rows.push(cells);
  });

  const width = Math.max(...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  const [head = [], ...body] = rows;
  const separator = Array.from({ length: width }, () => "---");

  [head, separator, ...body].forEach((cells, index) => {
    if (index > 0) state.ensureNewLine();
    state.write(line(cells));
  });
  state.closeBlock(table);
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const cellText = (cell: DocumentNode): string =>
  markdownSerializer
    .serialize(cell, { tightLists: true })
    .trim()
    .replace(/\\\n/g, "<br>")
    .replace(/\n+/g, "<br>")
    .replace(/\|/g, "\\|");
