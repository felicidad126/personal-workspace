import type { DBSchema } from "idb";
import type { z } from "@/core/validation";
import type { ID, StoreName, Timestamp } from "@/core/types";
import {
  attachmentSchema,
  type Attachment,
} from "@/modules/attachments/model/attachment";
import {
  databaseRecordSchema,
  type DatabaseRecord,
} from "@/modules/databases/model/database-record";
import {
  databaseViewSchema,
  type DatabaseView,
} from "@/modules/databases/model/database-view";
import {
  workspaceDatabaseSchema,
  type WorkspaceDatabase,
} from "@/modules/databases/model/workspace-database";
import { pageSchema, type Page } from "@/modules/notes/model/page";
import type { Revision } from "@/modules/notes/model/revision";
import { projectSchema, type Project } from "@/modules/projects/model/project";
import type { KeyValueEntry } from "@/modules/settings/model/key-value";
import type { Workspace } from "@/modules/settings/model/workspace";
import { taskSchema, type Task } from "@/modules/tasks/model/task";

export interface AttachmentBlob {
  id: ID;
  blob: Blob;
}

/** Tipe store dan index versi terkini. Struktur sebenarnya dibentuk oleh `migrations/`. */
export interface WorkspaceDB extends DBSchema {
  workspaces: { key: ID; value: Workspace };
  pages: {
    key: ID;
    value: Page;
    indexes: {
      byWorkspace: ID;
      byProject: ID;
      byParent: ID;
      byUpdatedAt: Timestamp;
      byTag: string;
    };
  };
  tasks: {
    key: ID;
    value: Task;
    indexes: {
      byWorkspace: ID;
      byProject: ID;
      byPage: ID;
      byParent: ID;
      byDueDate: number;
      byStatus: string;
    };
  };
  projects: {
    key: ID;
    value: Project;
    indexes: { byWorkspace: ID; byStatus: string };
  };
  databases: {
    key: ID;
    value: WorkspaceDatabase;
    indexes: { byWorkspace: ID };
  };
  databaseRecords: {
    key: ID;
    value: DatabaseRecord;
    indexes: { byDatabase: ID; byDatabasePosition: [ID, number] };
  };
  databaseViews: {
    key: ID;
    value: DatabaseView;
    indexes: { byDatabase: ID };
  };
  attachments: {
    key: ID;
    value: Attachment;
    indexes: { byPage: ID; byProject: ID };
  };
  attachmentBlobs: { key: ID; value: AttachmentBlob };
  revisions: {
    key: ID;
    value: Revision;
    indexes: { byPageCreatedAt: [ID, Timestamp] };
  };
  settings: { key: string; value: KeyValueEntry };
  metadata: { key: string; value: KeyValueEntry };
}

/** Skema validasi untuk store yang isinya entity ber-`rev`. */
export const ENTITY_SCHEMAS = {
  pages: pageSchema,
  tasks: taskSchema,
  projects: projectSchema,
  databases: workspaceDatabaseSchema,
  databaseRecords: databaseRecordSchema,
  databaseViews: databaseViewSchema,
  attachments: attachmentSchema,
} satisfies Partial<Record<StoreName, z.ZodType>>;

export type EntityStoreName = keyof typeof ENTITY_SCHEMAS;
export type EntityOf<S extends EntityStoreName> = WorkspaceDB[S]["value"];
