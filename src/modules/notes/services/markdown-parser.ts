import MarkdownIt from "markdown-it";
import { alignOrderedLists } from "./list-indent";
import { pairLeftoverStrong } from "./strong-pairs";

// HTML di dalam Markdown diizinkan karena melewati skema yang sama dengan impor HTML.
const markdown = new MarkdownIt({ html: true, linkify: true });
// Hanya alamat dengan protokol yang menjadi tautan; "catatan.id" tetap teks.
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
markdown.inline.ruler2.after("balance_pairs", "leftover_strong", pairLeftoverStrong);

type BlockState = Parameters<Parameters<typeof markdown.block.ruler.push>[1]>[0];

const lineAt = (state: BlockState, line: number): string =>
  state.src
    .slice(
      (state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0),
      state.eMarks[line] ?? state.src.length,
    )
    .trim();

// `- [x]` di awal butir daftar menjadi kotak centang.
markdown.core.ruler.after("inline", "checklist", ({ tokens }) => {
  tokens.forEach((token, index) => {
    const mark = /^\[([ x])\](?=\s|$)/i.exec(token.content)?.[1];
    const first = token.children?.[0];
    if (mark === undefined || first?.type !== "text") return;
    if (tokens[index - 2]?.type !== "list_item_open") return;
    first.type = "html_inline";
    const rest = first.content.slice(3).trimStart();
    first.content = `<input type="checkbox"${mark === " " ? "" : " checked"}>${markdown.utils.escapeHtml(rest)}`;
  });
});

// Kotak info Docmost, dari `:::info` sampai `:::`, menjadi kutipan.
markdown.block.ruler.before(
  "fence",
  "callout",
  (state, startLine, endLine, silent) => {
    if (!/^:::\s*[a-z]+$/i.test(lineAt(state, startLine))) return false;
    if (silent) return true;
    let depth = 1;
    let end = startLine;
    while (depth > 0 && ++end < endLine) {
      const line = lineAt(state, end);
      if (line === ":::") depth -= 1;
      else if (/^:::\s*[a-z]+$/i.test(line)) depth += 1;
    }
    const { lineMax, parentType } = state;
    state.push("blockquote_open", "blockquote", 1);
    state.parentType = "blockquote";
    state.lineMax = end;
    state.md.block.tokenize(state, startLine + 1, end);
    state.push("blockquote_close", "blockquote", -1);
    Object.assign(state, { lineMax, parentType, line: Math.min(end + 1, endLine) });
    return true;
  },
  { alt: ["paragraph", "blockquote", "list"] },
);

// Isi catatan kaki tetap teks. Tanpa ini, `[^1]: kata` dianggap alamat tautan lalu hilang.
markdown.block.ruler.before("reference", "footnote", (state, line, _end, silent) => {
  const content = lineAt(state, line);
  if (!/^\[\^[^\]\s]+\]:/.test(content)) return false;
  if (silent) return true;
  state.push("paragraph_open", "p", 1);
  const inline = state.push("inline", "", 0);
  Object.assign(inline, { content, map: [line, line + 1], children: [] });
  state.push("paragraph_close", "p", -1);
  state.line = line + 1;
  return true;
});

export const renderMarkdown = (source: string): string =>
  markdown.render(alignOrderedLists(source));
