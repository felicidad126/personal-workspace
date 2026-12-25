import { z } from "@/core/validation";
import { timestampSchema, type Transaction } from "@/core/types";

/** Bentuk record di store `settings` dan `metadata`. */
export const keyValueEntrySchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
  updatedAt: timestampSchema,
});
export type KeyValueEntry = z.infer<typeof keyValueEntrySchema>;

/** Nilai yang dibaca bertipe `unknown`; pemanggil yang memvalidasinya. */
export interface KeyValueRepository {
  get(key: string, tx?: Transaction): Promise<unknown>;
  getAll(): Promise<Record<string, unknown>>;
  set(key: string, value: unknown, tx?: Transaction): Promise<void>;
}
