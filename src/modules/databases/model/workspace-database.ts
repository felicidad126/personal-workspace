import { z } from "@/core/validation";
import { baseEntitySchema, idSchema } from "@/core/types";

export const propertyTypeSchema = z.enum([
  "text",
  "number",
  "checkbox",
  "date",
  "select",
  "multi_select",
  "url",
]);
export type PropertyType = z.infer<typeof propertyTypeSchema>;

export const databasePropertySchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  type: propertyTypeSchema,
  /** Hanya untuk `select` dan `multi_select`. Urutannya dipakai saat mengurutkan. */
  options: z.array(z.string().min(1)).exactOptional(),
});
export type DatabaseProperty = z.infer<typeof databasePropertySchema>;

export const workspaceDatabaseSchema = baseEntitySchema.extend({
  name: z.string().min(1),
  /** Urutan array adalah urutan kolom default. */
  properties: z.array(databasePropertySchema),
});
export type WorkspaceDatabase = z.infer<typeof workspaceDatabaseSchema>;

export const hasOptions = (type: PropertyType): boolean =>
  type === "select" || type === "multi_select";
