import type { ID } from "@/core/types";
import { toInputText, type PropertyValue } from "../model/property-value";
import type { DatabaseProperty } from "../model/workspace-database";
import type { DatabaseRow } from "../services/record-service";
import {
  EDITOR_ID,
  findEditor,
  focusEditor,
  readEditor,
  type EditingCell,
} from "./cell-editor";
import { cellId, type GridListeners } from "./data-grid";
import {
  cellOf,
  dropCaret,
  focusCell,
  focusTargetOf,
  moveFocus,
  neighbourOf,
  setEntry,
} from "./grid-navigation";
import { pickOptions } from "./option-picker";

export interface GridHost {
  rows: () => readonly DatabaseRow[];
  columns: () => readonly DatabaseProperty[];
  editing: () => EditingCell | undefined;
  setEditing: (editing: EditingCell | undefined) => void;
  /** Menggambar sekarang juga, tanpa menunggu frame berikutnya. */
  flush: () => void;
  /** Melaporkan kegagalannya sendiri; hasilnya menyatakan apakah nilainya tersimpan. */
  save: (
    row: DatabaseRow,
    propertyId: ID,
    value: PropertyValue | undefined,
  ) => Promise<boolean>;
  /** Isian yang ditolak setelah fokusnya sudah berpindah. */
  onRejected: (message: string) => void;
  onError: (error: unknown) => void;
}

export interface GridController {
  listeners: GridListeners;
  /** Memfokuskan sel pertama sebuah baris, dan mulai mengisinya bila berupa teks. */
  startRow: (rowId: ID) => void;
  /** Menyimpan sel yang masih diedit, misalnya sebelum halaman ditutup. */
  finish: () => void;
}

/** Tipe yang mulai diedit begitu pengguna mengetik di atas selnya. */
const TYPEABLE = ["text", "number", "url"];

const isTyping = ({
  key,
  ctrlKey,
  metaKey,
  altKey,
  isComposing,
}: KeyboardEvent): boolean =>
  key.length === 1 && key !== " " && !ctrlKey && !metaKey && !altKey && !isComposing;

/** Menerjemahkan ketikan dan klik pada tabel menjadi navigasi dan pengeditan sel. */
export function createGridController(host: GridHost): GridController {
  const find = (cell: HTMLTableCellElement | null) => {
    const row = host
      .rows()
      .find(({ id }) => id === cell?.closest<HTMLElement>("[data-row]")?.dataset.row);
    const property = host.columns().find(({ id }) => id === cell?.dataset.property);
    return cell && row && property ? { cell, row, property } : undefined;
  };

  const edit = (
    { row, property }: { row: DatabaseRow; property: DatabaseProperty },
    { text, opensPicker = false }: { text?: string; opensPicker?: boolean } = {},
  ) => {
    const current = row.values[property.id];
    if (property.type === "checkbox") return;
    if (property.type === "multi_select") {
      pickOptions(property, Array.isArray(current) ? current : [])
        .then((options) => {
          if (options) void host.save(row, property.id, options);
        })
        .catch(host.onError);
      return;
    }
    host.setEditing({
      rowId: row.id,
      property,
      text: text ?? toInputText(property.type, current),
    });
    host.flush();
    const editor = findEditor(document);
    if (editor) focusEditor(editor, opensPicker);
  };

  /** Menutup editor. Fokus kembali ke selnya bila masih berada di editor. */
  const close = (editing: EditingCell) => {
    const cell = document.getElementById(cellId(editing.rowId, editing.property.id));
    // Dikosongkan lebih dulu, karena memindahkan fokus memicu `focusout`.
    host.setEditing(undefined);
    if (findEditor(document) === document.activeElement) cell?.focus();
    host.flush();
    dropCaret();
  };

  /** Mengembalikan ketikan yang gagal disimpan, kecuali pengguna sudah mengedit sel lain. */
  const reopen = (editing: EditingCell) => {
    if (host.editing()) return;
    const cell = document.getElementById(cellId(editing.rowId, editing.property.id));
    const isFocused = cell === document.activeElement;
    host.setEditing(editing);
    host.flush();
    const editor = findEditor(document);
    if (editor && isFocused) focusEditor(editor, false);
  };

  /** Menyimpan isi editor. Mengembalikan `false` bila isinya ditolak. */
  const commit = (whenRejected: "keep" | "discard"): boolean => {
    const editing = host.editing();
    const editor = findEditor(document);
    if (!editing || !editor) return true;
    const { rowId, property } = editing;
    const parsed = readEditor(editor, property);
    if (parsed.problem !== undefined) {
      if (whenRejected === "keep") {
        host.setEditing({ ...editing, text: editor.value, problem: parsed.problem });
        host.flush();
        return false;
      }
      const typed = editor.value ? `“${editor.value}” ` : "";
      close(editing);
      host.onRejected(
        `Isi baru ${typed}untuk kolom “${property.name}” tidak disimpan. ${parsed.problem}`,
      );
      return false;
    }
    close(editing);
    const row = host.rows().find(({ id }) => id === rowId);
    const text = toInputText(property.type, parsed.value);
    if (row && text !== toInputText(property.type, row.values[property.id])) {
      const typed = editor.value;
      void host.save(row, property.id, parsed.value).then((isSaved) => {
        if (!isSaved) reopen({ rowId, property, text: typed });
      });
    }
    return true;
  };

  const onEditorKeyDown = (event: KeyboardEvent, editing: EditingCell) => {
    const { key, shiftKey, isComposing } = event;
    if (isComposing) return;
    if (key === "Escape") {
      event.preventDefault();
      close(editing);
    } else if (key === "Enter" && !shiftKey) {
      event.preventDefault();
      commit("keep");
    } else if (key === "Tab") {
      const cell = cellOf(event.target);
      const next = cell && neighbourOf(cell, shiftKey ? -1 : 1);
      // Tetap di sel ini bila ditolak, atau bila tidak ada sel lagi ke arah itu.
      event.preventDefault();
      const nextTarget = next && focusTargetOf(next);
      if (commit("keep") && nextTarget) {
        focusCell(document.getElementById(nextTarget.id) ?? nextTarget);
      }
    }
  };

  const onCellKeyDown = (event: KeyboardEvent) => {
    const found = find(cellOf(event.target));
    if (!found) return;
    const { row, property } = found;
    const value = row.values[property.id];
    const { key, ctrlKey, metaKey } = event;

    if (key === "Enter" && (ctrlKey || metaKey)) {
      if (property.type === "url") found.cell.querySelector("a")?.click();
    } else if (key === "Enter" || key === "F2") {
      event.preventDefault();
      if (property.type === "checkbox") void host.save(row, property.id, value !== true);
      else edit(found, { opensPicker: true });
    } else if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      if (value !== undefined) void host.save(row, property.id, undefined);
    } else if (TYPEABLE.includes(property.type) && isTyping(event)) {
      event.preventDefault();
      edit(found, { text: key });
    }
  };

  return {
    startRow: (rowId) => {
      const [first] = host.columns();
      if (!first) return;
      const target = document.getElementById(cellId(rowId, first.id));
      if (target) focusCell(target);
      const found = find(cellOf(target));
      if (found && TYPEABLE.includes(first.type)) edit(found);
    },
    finish: () => {
      commit("discard");
    },
    listeners: {
      onClick: ({ target }) => {
        const isInteractive = (target as Element).closest("a, button, label, .menu");
        const found = find(cellOf(target));
        if (!found || isInteractive || "editing" in found.cell.dataset) return;
        edit(found, { opensPicker: true });
      },
      onChange: ({ target }) => {
        const found = find(cellOf(target));
        if (!found) return;
        if (target instanceof HTMLInputElement && target.type === "checkbox") {
          void host.save(found.row, found.property.id, target.checked);
        }
      },
      onKeyDown: (event) => {
        const { target, currentTarget } = event;
        if (event.defaultPrevented || (target as Element).closest(".menu")) return;
        const editing = host.editing();
        if (editing && (target as Element).id === EDITOR_ID)
          onEditorKeyDown(event, editing);
        else if (!moveFocus(event, currentTarget as HTMLTableElement))
          onCellKeyDown(event);
      },
      onFocusIn: ({ target, currentTarget }) => {
        const cell = cellOf(target);
        const element = target as HTMLElement;
        if (!cell || element.id === EDITOR_ID || element.closest(".menu")) return;
        setEntry(currentTarget as HTMLTableElement, focusTargetOf(cell));
        dropCaret();
      },
      onFocusOut: ({ target }) => {
        if ((target as Element).id === EDITOR_ID) commit("discard");
      },
    },
  };
}
