import { z } from "@/core/validation";
import { baseEntitySchema, idSchema } from "@/core/types";

/** Metadata saja. Isi biner diakses lewat `AttachmentStore` dengan ID yang sama. */
export const attachmentSchema = baseEntitySchema.extend({
  pageId: idSchema.exactOptional(),
  projectId: idSchema.exactOptional(),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  size: z.number().int().nonnegative(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
