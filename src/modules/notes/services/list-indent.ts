interface Item {
  /** Kolom penanda daftar di sumbernya. */
  readonly column: number;
  /** Lebar penanda beserta spasinya, misalnya 3 untuk "1. ". */
  readonly width: number;
  /** Tambahan jorokan untuk isinya. Kosong sampai baris isi pertamanya terbaca. */
  shift?: number;
}

const ITEM = /^( *)(?:[-*+]|(\d{1,9})[.)])( +|$)/;
const FENCE = /^ *(`{3,}|~{3,})/;
const QUOTE = /^( *)> ?/;

/** Jorokan yang dipakai Docmost untuk isi butir daftar apa pun. */
const INDENT = 2;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * Docmost menjorokkan isi daftar bernomor sebanyak 2 spasi, sedangkan Markdown butuh selebar
 * nomornya. Tanpa penyesuaian ini, anak daftarnya terlepas dan nomornya bergeser.
 */
export function alignOrderedLists(source: string): string {
  return /^[ >]*\d{1,9}[.)] /m.test(source)
    ? alignLines(source.split(/\r?\n/)).join("\n")
    : source;
}

function alignLines(lines: readonly string[]): string[] {
  const aligned: string[] = [];
  let items: Item[] = [];
  let fence: string | undefined;
  let afterText = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "") {
      aligned.push(line);
      afterText = false;
      continue;
    }

    const indent = indentOf(line);
    const open = items.filter(({ column }) => indent >= column + INDENT);
    if (open.length < items.length) {
      items = open;
      fence = undefined;
    }
    const parent = items.at(-1);
    if (parent && parent.shift === undefined) {
      const missing = parent.width - (indent - parent.column);
      parent.shift = missing > 0 ? parent.width - INDENT : 0;
    }
    const padding = " ".repeat(items.reduce((sum, { shift = 0 }) => sum + shift, 0));

    if (fence !== undefined) {
      aligned.push(padding + line);
      const closing = line.trim();
      if (closing.startsWith(fence) && /^(`+|~+)$/.test(closing)) fence = undefined;
      continue;
    }

    if (QUOTE.test(line)) {
      let end = index;
      while (end < lines.length && QUOTE.test(lines[end] ?? "")) end += 1;
      const quoted = lines.slice(index, end).map((text) => text.replace(QUOTE, ""));
      const prefix = `${padding}${" ".repeat(indent)}> `;
      aligned.push(...alignLines(quoted).map((text) => prefix + text));
      index = end - 1;
      afterText = false;
      continue;
    }

    aligned.push(padding + line);
    const [marker, , number, space] = ITEM.exec(line) ?? [];
    // Kalimat yang barisnya kebetulan diawali "2026. " bukan daftar.
    const interrupts = number === undefined || Number(number) === 1 || !afterText;
    if (marker !== undefined && interrupts) {
      const width =
        number !== undefined && space === " " ? marker.length - indent : INDENT;
      items.push({ column: indent, width });
      fence = FENCE.exec(line.slice(marker.length))?.[1];
      afterText = false;
    } else {
      fence = FENCE.exec(line)?.[1];
      afterText = items.length === 0 && fence === undefined;
    }
  }
  return aligned;
}
