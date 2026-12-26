import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

const SELECTOR = '[data-type="details"]';

const toggleOf = (details: Element | null | undefined) =>
  details?.querySelector<HTMLElement>(":scope > button");

const isOpen = (details: Element | null | undefined): boolean =>
  toggleOf(details)?.ariaExpanded === "true";

/** Langsung terbuka, agar tempat menulis isinya terlihat. */
export function insertDetails(editor: Editor): void {
  if (!editor.chain().focus().setDetails().run()) return;
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const element = node instanceof Element ? node : node.parentElement;
  toggleOf(element?.closest(SELECTOR))?.click();
}

/**
 * Enter di judul blok lipat yang terbuka masuk ke paragraf kosong di awal isinya, bila ada.
 * Selain itu Tiptap menyisipkan paragraf baru.
 */
export function enterDetails(editor: Editor, event: KeyboardEvent): boolean {
  const { state, view } = editor;
  const { $head, empty } = state.selection;
  if (event.key !== "Enter" || event.isComposing || !empty) return false;
  if ($head.parent.type.name !== "detailsSummary") return false;
  const first = state.doc.nodeAt($head.after())?.firstChild;
  if (first?.type.name !== "paragraph" || first.content.size > 0) return false;
  const summary = view.nodeDOM($head.before());
  if (!(summary instanceof Element) || !isOpen(summary.closest(SELECTOR))) return false;
  const inside = TextSelection.create(state.doc, $head.after() + 2);
  view.dispatch(state.tr.setSelection(inside).scrollIntoView());
  return true;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Backspace di judul blok lipat menghapus satu huruf utuh. Tiptap menghapus satu unit
 * UTF-16, sehingga emoji terpotong dan tersimpan sebagai huruf rusak.
 */
export function backspaceInSummary(editor: Editor, event: KeyboardEvent): boolean {
  const { state, view } = editor;
  const { $head, empty } = state.selection;
  if (event.key !== "Backspace" || event.isComposing || !empty) return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  if ($head.parent.type.name !== "detailsSummary" || $head.parentOffset === 0) {
    return false;
  }
  const before = $head.parent.textBetween(0, $head.parentOffset);
  const { index = 0 } = [...graphemes.segment(before)].at(-1) ?? {};
  const from = $head.start() + index;
  view.dispatch(state.tr.delete(from, $head.pos).scrollIntoView());
  return true;
}

/** Letak semua blok lipat yang sedang terbuka. */
export function openDetails({ view }: Editor): number[] {
  return [...view.dom.querySelectorAll(SELECTOR)]
    .filter(isOpen)
    .map((details) => view.posAtDOM(details, 0) - 1);
}

/** Membuka lagi yang tertutup karena digambar ulang setelah dipindahkan. */
export function reopenDetails({ view }: Editor, positions: readonly number[]): void {
  for (const position of positions) {
    const details = view.nodeDOM(position);
    if (details instanceof Element && !isOpen(details)) toggleOf(details)?.click();
  }
}
