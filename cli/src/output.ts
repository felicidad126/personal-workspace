import type { ChangeSummary } from "./engine/change-set";

/** Cukup untuk membedakan data, dan tetap dapat dipakai sebagai rujukan. */
const SHORT_ID_LENGTH = 8;
const MAX_CELL_LENGTH = 60;
const MAX_CHANGES = 10;
const ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Isi catatan tidak boleh mengendalikan terminal. */
const clean = (text: string): string =>
  // eslint-disable-next-line no-control-regex -- karakter kendali memang yang dibuang
  text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

const isEmpty = (value: unknown): boolean =>
  typeof value === "object" && value !== null && Object.keys(value).length === 0;

function inline(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (value === true) return "ya";
  if (value === false) return "tidak";
  if (isEmpty(value)) return "tidak ada";
  if (Array.isArray(value)) return value.map(inline).join(", ");
  if (isRow(value)) {
    return Object.entries(value)
      .map(([name, item]) => `${name}: ${inline(item)}`)
      .join(", ");
  }
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return clean(ID.test(text) ? text.slice(0, SHORT_ID_LENGTH) : text);
}

function cell(value: unknown): string {
  const text = inline(value).replace(/\s+/g, " ");
  return text.length > MAX_CELL_LENGTH ? `${text.slice(0, MAX_CELL_LENGTH - 1)}…` : text;
}

/** Sel database mendapat kolomnya sendiri. */
const flatten = ({ values, ...row }: Row): Row =>
  isRow(values)
    ? { ...row, ...values, ...row }
    : { ...row, ...(values !== undefined && { values }) };

function table(items: readonly Row[]): string {
  const rows = items.map(flatten);
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const lines = [names, ...rows.map((row) => names.map((name) => cell(row[name])))];
  const widths = names.map((_, column) =>
    Math.max(...lines.map((line) => line[column]?.length ?? 0)),
  );
  return lines
    .map((line) =>
      line
        .map((text, column) => text.padEnd(widths[column] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

/** Hasil perintah untuk dibaca manusia. */
export function describeData(data: unknown): string {
  if (data === undefined) return "";
  if (Array.isArray(data)) {
    if (data.length === 0) return "Tidak ada.";
    return data.every(isRow) ? table(data) : data.map(inline).join("\n");
  }
  if (!isRow(data)) return inline(data);

  const { content, ...fields } = data;
  const lines = Object.entries(fields).map(([name, value]) =>
    Array.isArray(value) && value.some(isRow)
      ? `${name}:\n${describeData(value).replace(/^/gm, "  ")}`
      : `${name}: ${inline(value)}`,
  );
  if (content !== undefined) {
    const text =
      typeof content === "string" ? clean(content) : JSON.stringify(content, null, 2);
    lines.push("", text);
  }
  return lines.join("\n");
}

const ACTIONS = { created: "Dibuat", updated: "Diubah", deleted: "Dihapus" };
const TYPES: Record<string, string> = {
  note: "catatan",
  task: "tugas",
  record: "baris",
  setting: "pengaturan",
};

export function describeChanges(changes: readonly ChangeSummary[]): string {
  if (changes.length === 0) return "Tidak ada yang berubah.";
  const lines = changes.slice(0, MAX_CHANGES).map(({ action, type, id, title }) => {
    const name = title === undefined ? "" : ` “${cell(title)}”`;
    return `${ACTIONS[action]}: ${TYPES[type] ?? type}${name} (${inline(id)})`;
  });
  const rest = changes.length - MAX_CHANGES;
  return [...lines, ...(rest > 0 ? [`… dan ${rest} lainnya`] : [])].join("\n");
}
