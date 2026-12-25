import { nothing, render, type TemplateResult } from "lit-html";
import type { Store } from "@/core/utilities";

export type Unmount = () => void;

export interface View {
  /** Me-render sekarang juga, untuk elemen yang harus langsung menerima fokus. */
  flush: () => void;
  unmount: Unmount;
}

/**
 * Me-render `template` ke `root` dan mengulanginya setiap kali `store` berubah. Beberapa
 * perubahan dalam satu frame hanya menghasilkan satu render. Mengembalikan fungsi pelepas.
 */
export const mountView = <T extends object>(
  root: HTMLElement,
  store: Store<T>,
  template: (state: T) => TemplateResult,
): Unmount => createView(root, store, template).unmount;

/** Seperti `mountView`, tetapi waktu render-nya dapat diatur. */
export function createView<T extends object>(
  root: HTMLElement,
  store: Store<T>,
  template: (state: T) => TemplateResult,
  afterDraw?: () => void,
): View {
  let frame: number | undefined;

  const draw = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    keepFocus(root, () => {
      render(template(store.get()), root);
    });
    afterDraw?.();
  };

  draw();
  const unsubscribe = store.subscribe(() => {
    frame ??= requestAnimationFrame(draw);
  });

  return {
    flush: draw,
    unmount: () => {
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
      clear(root);
    },
  };
}

/**
 * Mengosongkan `root`, yang disembunyikan lebih dulu: di Chromium, biaya melepas baris dengan
 * `content-visibility` yang masih ditata tumbuh kuadratik terhadap jumlah barisnya.
 */
function clear(root: HTMLElement): void {
  // Bukan atribut `hidden`, yang kalah oleh `display` di stylesheet.
  root.style.display = "none";
  root.getBoundingClientRect();
  render(nothing, root);
  root.style.display = "";
}

/**
 * Menjalankan `draw`, lalu memulihkan fokus bila baris yang memuatnya berpindah atau hilang:
 * ke elemen dengan `id` yang sama, ke elemen sejenis di urutan yang sama, atau ke judul
 * maupun kolom pertama di `root`.
 */
function keepFocus(root: HTMLElement, draw: () => void): void {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.id || !root.contains(focused)) {
    draw();
    return;
  }
  const [kind] = focused.classList;
  const findPeers = () =>
    kind ? [...root.querySelectorAll<HTMLElement>(`.${CSS.escape(kind)}`)] : [];
  const index = findPeers().indexOf(focused);

  draw();
  if (document.activeElement === focused) return;
  // Keterlihatan baru diperiksa di sini, karena mahal pada tabel dengan ribuan sel.
  const peers = findPeers();
  const target = [
    document.getElementById(focused.id),
    ...peers.slice(index),
    ...peers.slice(0, index).reverse(),
  ].find((element) => element?.checkVisibility());
  (target ?? root.querySelector<HTMLElement>("h1, input"))?.focus();
}

/** Untuk halaman tanpa state. */
export function mountStatic(root: HTMLElement, template: TemplateResult): Unmount {
  render(template, root);
  return () => {
    clear(root);
  };
}
