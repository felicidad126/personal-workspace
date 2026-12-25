import type { z } from "@/core/validation";
import type { BackupStore } from "@/modules/backup/model/backup-format";
import { revisionSchema } from "@/modules/notes/model/revision";
import { keyValueEntrySchema } from "@/modules/settings/model/key-value";
import { workspaceSchema } from "@/modules/settings/model/workspace";
import { ENTITY_SCHEMAS, type WorkspaceDB } from "../database/schema";

export type WorkspaceRows = { [S in BackupStore]: WorkspaceDB[S]["value"][] };

/** Skema satu record untuk setiap store yang dicadangkan. */
export const ROW_SCHEMAS: { [S in BackupStore]: z.ZodType<WorkspaceDB[S]["value"]> } = {
  ...ENTITY_SCHEMAS,
  workspaces: workspaceSchema,
  revisions: revisionSchema,
  settings: keyValueEntrySchema,
};

/** Key utama record; `settings` memakai `key`, sisanya `id`. */
export const keyOf = (row: object): string => {
  const { id, key } = row as { id?: string; key?: string };
  return id ?? key ?? "";
};

/** Memberi kesempatan browser menggambar dan menerima masukan di antara potongan kerja. */
export const pause = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
