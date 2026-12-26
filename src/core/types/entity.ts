import { z } from "@/core/validation";

export const idSchema = z.uuid();
export type ID = z.infer<typeof idSchema>;

/** Batas `Date`. Nilai di luarnya tidak dapat ditampilkan sebagai tanggal. */
export const MAX_DATE_MS = 8.64e15;

/** Epoch milliseconds. */
export const timestampSchema = z.number().int().nonnegative().max(MAX_DATE_MS);
export type Timestamp = z.infer<typeof timestampSchema>;

/**
 * Tanggal kalender tanpa jam: epoch ms pukul 00.00 UTC pada tanggal itu, sama dengan
 * `valueAsNumber` milik `<input type="date">`. Tidak bergeser bila zona waktu berubah.
 */
export const dateSchema = z.number().int().min(-MAX_DATE_MS).max(MAX_DATE_MS);

export const baseEntitySchema = z.object({
  id: idSchema,
  workspaceId: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** Bertambah satu pada setiap write; dipakai untuk mendeteksi stale write. */
  rev: z.number().int().positive(),
});
export type BaseEntity = z.infer<typeof baseEntitySchema>;

/** Field yang diisi repository, bukan pemanggil. */
type ManagedField = "id" | "createdAt" | "updatedAt" | "rev";

/**
 * Data untuk membuat entity. `id` boleh ditentukan pemanggil bila harus diketahui lebih
 * dulu, misalnya attachment yang blob-nya ditulis sebelum metadata.
 */
export type NewEntity<T extends BaseEntity> = Omit<T, ManagedField> & {
  id?: ID;
  /** Hanya untuk data yang pindah dari program lain. Tanpa ini, waktunya sekarang. */
  createdAt?: number | undefined;
  updatedAt?: number | undefined;
};
