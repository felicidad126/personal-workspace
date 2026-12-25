import { z } from "@/core/validation";
import { idSchema, timestampSchema, type Transaction } from "@/core/types";

export const workspaceSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(200),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Workspace = z.infer<typeof workspaceSchema>;

export interface WorkspaceRepository {
  list(tx?: Transaction): Promise<Workspace[]>;
  create(input: Pick<Workspace, "name">, tx?: Transaction): Promise<Workspace>;
}
