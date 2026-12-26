import type { DomainEvent, EventBus } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import {
  IdbRecordRepository,
  IdbViewRepository,
} from "@/infrastructure/database/repositories/database-repositories";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { IdbKeyValueRepository } from "@/infrastructure/database/repositories/key-value-repository";
import {
  IdbPageRelations,
  IdbPageRepository,
} from "@/infrastructure/database/repositories/page-repository";
import { IdbProjectRelations } from "@/infrastructure/database/repositories/project-relations";
import {
  idbTaskReferences,
  IdbTaskRepository,
} from "@/infrastructure/database/repositories/task-repository";
import { IdbWorkspaceRepository } from "@/infrastructure/database/repositories/workspace-repository";
import { IdbTransactionRunner } from "@/infrastructure/database/transaction";
import { IdbAttachmentStore } from "@/infrastructure/storage/idb-attachment-store";
import { AttachmentService } from "@/modules/attachments";
import type { AttachmentStore } from "@/modules/attachments/model/attachment-store";
import { createDatabaseServices } from "@/modules/databases";
import { NoteService } from "@/modules/notes";
import { ProjectService } from "@/modules/projects";
import { SettingsService, WorkspaceService } from "@/modules/settings";
import type { Workspace } from "@/modules/settings/model/workspace";
import { TaskService } from "@/modules/tasks";
import { createSearchSources } from "./search-sources";

export interface DataOptions {
  /** Tempat isi lampiran, bila bukan hanya di database ini. */
  attachmentStore?: AttachmentStore;
  /** Harus selesai sebelum lampiran tanpa rujukan boleh dihapus. */
  beforeCleanup?: () => Promise<void>;
}

/** Workspace di database ini, yang dibuat bila belum ada. */
export const openWorkspace = (db: Database): Promise<Workspace> =>
  new WorkspaceService(
    new IdbTransactionRunner(db),
    new IdbWorkspaceRepository(db),
    new IdbKeyValueRepository(db, "metadata"),
  ).ensureDefault();

/**
 * Merakit service yang hanya membutuhkan database. Dipisahkan dari `createServices` karena
 * `cli/` menjalankan service yang sama tanpa tampilan aplikasi.
 */
export async function createDataServices(
  db: Database,
  events: EventBus<DomainEvent>,
  onError: (error: unknown) => void,
  { attachmentStore = new IdbAttachmentStore(db), beforeCleanup }: DataOptions = {},
) {
  const transactions = new IdbTransactionRunner(db);
  const metadata = new IdbKeyValueRepository(db, "metadata");
  const workspace = await openWorkspace(db);

  const options = { onInvalidRecord: onError };
  const attachmentRecords = new IdbEntityRepository(db, "attachments", options);
  const taskRecords = new IdbTaskRepository(db, "tasks", options);
  const pageRecords = new IdbPageRepository(db, "pages", options);
  const projectRecords = new IdbEntityRepository(db, "projects", options);
  const shared = { workspaceId: workspace.id, transactions, events };
  const notes = new NoteService({
    ...shared,
    pages: pageRecords,
    relations: new IdbPageRelations(db, pageRecords, taskRecords, attachmentRecords),
  });

  return {
    workspace,
    metadata,
    notes,
    tasks: new TaskService({
      ...shared,
      tasks: taskRecords,
      references: idbTaskReferences,
    }),
    projects: new ProjectService({
      ...shared,
      projects: projectRecords,
      relations: new IdbProjectRelations({
        tasks: taskRecords,
        pages: pageRecords,
        attachments: attachmentRecords,
      }),
    }),
    databases: createDatabaseServices({
      ...shared,
      databases: new IdbEntityRepository(db, "databases", options),
      records: new IdbRecordRepository(db, "databaseRecords", options),
      views: new IdbViewRepository(db, "databaseViews", options),
    }),
    attachments: new AttachmentService({
      workspaceId: workspace.id,
      attachments: attachmentRecords,
      store: attachmentStore,
      references: notes,
      ...(beforeCleanup && { beforeCleanup }),
    }),
    settings: new SettingsService(new IdbKeyValueRepository(db, "settings")),
    searchSources: createSearchSources({
      pages: pageRecords,
      tasks: taskRecords,
      projects: projectRecords,
    }),
  };
}

export type DataServices = Awaited<ReturnType<typeof createDataServices>>;
