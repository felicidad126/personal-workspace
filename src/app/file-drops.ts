/**
 * Browser membuka file yang dijatuhkan di luar editor dan meninggalkan aplikasi. Editor
 * sudah menangani miliknya sebelum event ini sampai ke `window`.
 */
export function ignoreStrayFileDrops(): void {
  for (const type of ["dragover", "drop"] as const) {
    window.addEventListener(type, (event) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    });
  }
}
