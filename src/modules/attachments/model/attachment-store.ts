import type { ID } from "@/core/types";

/** Satu-satunya jalur ke isi biner attachment. */
export interface AttachmentStore {
  /**
   * Menyimpan blob lalu membacanya kembali untuk memastikan isinya benar-benar terbaca.
   * Gagal bila `id` sudah dipakai: blob tidak pernah ditimpa.
   */
  put(id: ID, blob: Blob): Promise<void>;
  get(id: ID): Promise<Blob | undefined>;
  delete(id: ID): Promise<void>;
}
