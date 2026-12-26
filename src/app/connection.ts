import type { OfflineAccess } from "@/modules/settings";

/** Keterangan sambungan di bawah nama workspace. */
export interface ConnectionStatus {
  /** Kosong bila tidak ada yang perlu diketahui pengguna. */
  readonly text: string;
  subscribe(listener: () => void): void;
}

/** Tanpa server, internet hanya menentukan apakah file aplikasi dapat dimuat. */
export const internetConnection = (offline: OfflineAccess): ConnectionStatus => ({
  get text() {
    if (navigator.onLine) return "";
    return offline.status === "ready"
      ? "Offline, semua tetap berfungsi"
      : "Offline, belum semuanya siap";
  },
  subscribe(listener) {
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    offline.subscribe(listener);
  },
});
