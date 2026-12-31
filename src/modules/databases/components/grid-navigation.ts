/**
 * Navigasi sel menurut pola grid WAI-ARIA: seluruh tabel adalah satu perhentian Tab, dan
 * panah berpindah antar-sel. Posisi dibaca dari tabel yang sedang tampil, sehingga selalu
 * mengikuti urutan, filter, dan kolom terkini.
 */

const PAGE_ROWS = 10;

/** Elemen yang menerima fokus: isi interaktif sebuah sel, atau selnya sendiri. */
export const focusTargetOf = (cell: HTMLTableCellElement): HTMLElement =>
  cell.hasAttribute("tabindex")
    ? cell
    : (cell.querySelector<HTMLElement>("[tabindex]") ?? cell);

export const cellOf = (target: EventTarget | null): HTMLTableCellElement | null =>
  target instanceof Element ? target.closest<HTMLTableCellElement>("td, th") : null;

const cellAt = (
  table: HTMLTableElement,
  row: number,
  column: number,
): HTMLTableCellElement | undefined => {
  // Baris jumlah di kaki tabel hanya dibaca, jadi tidak ikut dijelajahi.
  const count = table.rows.length - (table.tFoot?.rows.length ?? 0);
  const cells = table.rows[clamp(row, count)]?.cells;
  return cells?.[clamp(column, cells.length)];
};

const clamp = (index: number, length: number): number =>
  Math.max(0, Math.min(index, length - 1));

/** Menjadikan `target` satu-satunya sel yang dicapai dengan Tab. */
export function setEntry(table: HTMLTableElement, target: HTMLElement): void {
  for (const entry of table.querySelectorAll<HTMLElement>('[tabindex="0"]')) {
    if (entry !== target) entry.tabIndex = -1;
  }
  target.tabIndex = 0;
}

/** Memastikan tabel tetap dapat dicapai setelah sel yang terakhir difokuskan hilang. */
export function ensureEntry(table: HTMLTableElement): void {
  if (table.querySelector('[tabindex="0"]')) return;
  // Kolom pertama hanya berisi menu baris.
  const cell = cellAt(table, 1, 1);
  if (cell) focusTargetOf(cell).tabIndex = 0;
}

/**
 * Membuang kursor teks yang tertinggal di sel setelah diklik atau selesai diedit. Selama
 * kursor itu ada, browser menghitung ulang posisinya pada setiap baris yang berpindah, dan
 * mengurutkan ribuan baris menjadi beberapa kali lebih lambat.
 */
export function dropCaret(): void {
  const selection = getSelection();
  if (selection?.type === "Caret") selection.removeAllRanges();
}

/** Memfokuskan sel dan menggulirnya sampai utuh; `focus()` membiarkan yang tampak sebagian. */
export function focusCell(target: HTMLElement): void {
  target.focus({ preventScroll: true });
  (cellOf(target) ?? target).scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Memindahkan fokus bila tombolnya adalah tombol navigasi. */
export function moveFocus(event: KeyboardEvent, table: HTMLTableElement): boolean {
  const cell = cellOf(event.target);
  const row = cell?.closest("tr");
  if (!cell || !row) return false;
  const target = destination(event, table, row.rowIndex, cell.cellIndex);
  if (!target) return false;
  event.preventDefault();
  focusCell(focusTargetOf(target));
  return true;
}

function destination(
  { key, ctrlKey, metaKey, altKey, shiftKey }: KeyboardEvent,
  table: HTMLTableElement,
  row: number,
  column: number,
): HTMLTableCellElement | undefined {
  if (altKey || shiftKey) return undefined;
  if (ctrlKey || metaKey) {
    if (key === "Home") return cellAt(table, 0, 0);
    if (key === "End") return cellAt(table, Infinity, Infinity);
    return undefined;
  }
  switch (key) {
    case "ArrowRight":
      return cellAt(table, row, column + 1);
    case "ArrowLeft":
      return cellAt(table, row, column - 1);
    case "ArrowDown":
      return cellAt(table, row + 1, column);
    case "ArrowUp":
      return cellAt(table, row - 1, column);
    case "PageDown":
      return cellAt(table, row + PAGE_ROWS, column);
    case "PageUp":
      return cellAt(table, row - PAGE_ROWS, column);
    case "Home":
      return cellAt(table, row, 0);
    case "End":
      return cellAt(table, row, Infinity);
    default:
      return undefined;
  }
}

/** Sel berikutnya menurut urutan baca, atau `undefined` di ujung tabel. */
export function neighbourOf(
  cell: HTMLTableCellElement,
  step: 1 | -1,
): HTMLTableCellElement | undefined {
  const cells = [
    ...(cell
      .closest("tbody")
      ?.querySelectorAll<HTMLTableCellElement>("[data-property]") ?? []),
  ];
  return cells[cells.indexOf(cell) + step];
}
