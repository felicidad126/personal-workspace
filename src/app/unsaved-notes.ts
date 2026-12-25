import { titleOf, type NoteSessions } from "@/modules/notes";
import type { Toaster } from "@/shared/components/toaster";

/**
 * Menyimpan perubahan yang tertunda setiap kali halaman ditinggalkan, dan memperingatkan
 * bila masih ada yang belum tersimpan. Hasilnya dipakai router sebelum berpindah halaman.
 */
export function guardUnsavedNotes(
  sessions: NoteSessions,
  toaster: Toaster,
): () => Promise<void> {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void sessions.flushAll();
  });
  window.addEventListener("beforeunload", (event) => {
    if (!sessions.hasUnsavedChanges) return;
    // Penyimpanan tidak dijamin selesai setelah halaman ditutup, jadi pengguna ditahan.
    void sessions.flushAll();
    event.preventDefault();
  });

  return async () => {
    for (const { state } of await sessions.flushAll()) {
      toaster.show(
        `Perubahan pada “${titleOf(state.page)}” belum tersimpan. Buka lagi catatan itu sebelum menutup aplikasi.`,
      );
    }
  };
}
