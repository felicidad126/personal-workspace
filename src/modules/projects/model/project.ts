import { z } from "@/core/validation";
import { baseEntitySchema, dateSchema } from "@/core/types";

export const projectStatusSchema = z.enum(["active", "on_hold", "completed"]);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

/** Nama token warna, sesuai `--project-*` di styles/tokens.css. */
export const projectColorSchema = z.enum([
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
]);
export type ProjectColor = z.infer<typeof projectColorSchema>;

export const projectSchema = baseEntitySchema.extend({
  name: z.string().min(1).max(200),
  description: z.string().exactOptional(),
  status: projectStatusSchema,
  archived: z.boolean(),
  /** Nama token warna, bukan nilai hex. */
  color: z.string().exactOptional(),
  startDate: dateSchema.exactOptional(),
  dueDate: dateSchema.exactOptional(),
});
export type Project = z.infer<typeof projectSchema>;
