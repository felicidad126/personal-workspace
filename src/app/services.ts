import { createEventBus, type DomainEvent } from "@/core/events";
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
import { AppServiceWorker } from "@/infrastructure/pwa/app-service-worker";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import { WorkerSearchEngine } from "@/infrastructure/search/worker-search-engine";
import { connectTabs } from "@/infrastructure/events/connect-tabs";
import { BrowserDeviceStorage } from "@/infrastructure/storage/browser-device-storage";
import { IdbAttachmentStore } from "@/infrastructure/storage/idb-attachment-store";
import { AttachmentService } from "@/modules/attachments";
import { BackupService } from "@/modules/backup";
import { createDatabaseServices } from "@/modules/databases";
import { NoteService, NoteSessions } from "@/modules/notes";
import { ProjectService } from "@/modules/projects";
import { SearchService } from "@/modules/search";
import {
  InstallService,
  SettingsService,
  StorageService,
  WorkspaceService,
  type AppInstaller,
} from "@/modules/settings";
import { TaskService } from "@/modules/tasks";
import { createSearchSources } from "./search-sources";
import { APP_VERSION } from "./version";

/** Merakit semua service di atas database yang sudah terbuka. */
export async function createServices(
  db: Database,
  installer: AppInstaller,
  onError: (error: unknown) => void,
) {
  const transactions = new IdbTransactionRunner(db);
  const metadata = new IdbKeyValueRepository(db, "metadata");
  const workspace = await new WorkspaceService(
    transactions,
    new IdbWorkspaceRepository(db),
    metadata,
  ).ensureDefault();

  const events = createEventBus<DomainEvent>(onError);
  connectTabs(events);

  const options = { onInvalidRecord: onError };
  const attachmentRecords = new IdbEntityRepository(db, "attachments", options);
  const taskRecords = new IdbTaskRepository(db, "tasks", options);
  const pageRecords = new IdbPageRepository(db, "pages", options);
  const shared = { workspaceId: workspace.id, transactions, events };
  const notes = new NoteService({
    ...shared,
    pages: pageRecords,
    relations: new IdbPageRelations(db, taskRecords, attachmentRecords),
  });

  const projectRecords = new IdbEntityRepository(db, "projects", options);
  const sessions = new NoteSessions(notes, events, onError);

  return {
    workspace,
    events,
    metadata,
    notes,
    sessions,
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
      store: new IdbAttachmentStore(db),
      references: notes,
    }),
    backup: new BackupService({
      storage: new IdbBackupStorage(db),
      metadata,
      events,
      appVersion: APP_VERSION,
      workspaceCreatedAt: workspace.createdAt,
      savePending: () => sessions.flushAll(),
    }),
    search: new SearchService({
      engine: new WorkerSearchEngine(),
      sources: createSearchSources({
        pages: pageRecords,
        tasks: taskRecords,
        projects: projectRecords,
      }),
      events,
      onError,
    }),
    settings: new SettingsService(new IdbKeyValueRepository(db, "settings")),
    storage: new StorageService(new BrowserDeviceStorage(), metadata),
    install: new InstallService(installer, metadata),
    serviceWorker: new AppServiceWorker(),
  };
}

export type Services = Awaited<ReturnType<typeof createServices>>;
