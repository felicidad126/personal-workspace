import { Window } from "happy-dom";

/** Konversi Markdown dan HTML memakai DOM, yang tidak ada di Node. */
export function provideDom(): void {
  const window = new Window();
  Object.assign(globalThis, {
    window,
    document: window.document,
    DOMParser: window.DOMParser,
  });
}
