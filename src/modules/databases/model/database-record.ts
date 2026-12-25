import { z } from "@/core/validation";
import { baseEntitySchema, idSchema } from "@/core/types";

/**
 * Hanya memeriksa bentuk umum. Kecocokan `values` dengan property database divalidasi
 * terpisah karena bergantung pada definisi database-nya.
 */
export const databaseRecordSchema = baseEntitySchema.extend({
  databaseId: idSchema,
  /** Key adalah ID property, bukan nama. */
  values: z.record(idSchema, z.unknown()),
  position: z.number(),
});
export type DatabaseRecord = z.infer<typeof databaseRecordSchema>;
