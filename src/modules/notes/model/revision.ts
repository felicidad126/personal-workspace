import { z } from "@/core/validation";
import { idSchema, timestampSchema } from "@/core/types";
import { richTextNodeSchema } from "./rich-text";

export const revisionSchema = z.object({
  id: idSchema,
  workspaceId: idSchema,
  pageId: idSchema,
  content: richTextNodeSchema,
  createdAt: timestampSchema,
});
export type Revision = z.infer<typeof revisionSchema>;
