/** Menyimpan `blob` sebagai file di perangkat pengguna. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  // Browser masih membaca URL ini setelah `click` selesai.
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
  }, 60_000);
}
