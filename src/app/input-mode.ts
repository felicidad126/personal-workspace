/**
 * Menandai `html` dengan `data-pointer` setelah sentuhan atau klik, sampai papan ketik dipakai
 * lagi. Safari menggambar garis fokus pada tombol yang difokuskan oleh dialog walaupun
 * dialognya dibuka dengan sentuhan; `global.css` memakai tanda ini untuk menyembunyikannya.
 */
export function trackInputMode(): void {
  const root = document.documentElement;
  const mark = ({ type }: Event) => {
    root.toggleAttribute("data-pointer", type === "pointerdown");
  };
  window.addEventListener("pointerdown", mark, { capture: true });
  window.addEventListener("keydown", mark, { capture: true });
}
