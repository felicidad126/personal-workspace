import { z } from "@/core/validation";
import { baseEntitySchema, idSchema, type ID, type NewEntity } from "@/core/types";

export const viewSortSchema = z.object({
  propertyId: idSchema,
  direction: z.enum(["asc", "desc"]),
});
export type ViewSort = z.infer<typeof viewSortSchema>;

export const viewFilterSchema = z.object({
  propertyId: idSchema,
  operator: z.enum([
    "equals",
    "not_equals",
    "contains",
    "not_contains",
    "greater_than",
    "less_than",
    "is_empty",
    "is_not_empty",
  ]),
  value: z.unknown().exactOptional(),
});
export type ViewFilter = z.infer<typeof viewFilterSchema>;

export const databaseViewSchema = baseEntitySchema.extend({
  databaseId: idSchema,
  name: z.string().min(1),
  type: z.enum(["table", "board", "gallery"]),
  filters: z.array(viewFilterSchema),
  sorts: z.array(viewSortSchema),
  groupBy: idSchema.exactOptional(),
  visibleProperties: z.array(idSchema),
});
export type DatabaseView = z.infer<typeof databaseViewSchema>;

/** View tabel tanpa filter dan urutan yang menampilkan semua `propertyIds`. */
export const newTableView = (
  workspaceId: ID,
  databaseId: ID,
  propertyIds: readonly ID[],
): NewEntity<DatabaseView> => ({
  workspaceId,
  databaseId,
  name: "Tabel",
  type: "table",
  filters: [],
  sorts: [],
  visibleProperties: [...propertyIds],
});
