/**
 * `ready`: aplikasi dapat dibuka tanpa internet. `preparing`: file aplikasi masih diunduh.
 * `unavailable`: browser tidak dapat menyimpan file aplikasi.
 */
export type OfflineStatus = "ready" | "preparing" | "unavailable";

export interface OfflineAccess {
  readonly status: OfflineStatus;
  subscribe(listener: () => void): () => void;
}
