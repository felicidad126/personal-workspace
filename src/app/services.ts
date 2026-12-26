import { createEventBus, type DomainEvent } from "@/core/events";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import type { Database } from "@/infrastructure/database/db";
import { connectTabs } from "@/infrastructure/events/connect-tabs";
import { AppServiceWorker } from "@/infrastructure/pwa/app-service-worker";
import { WorkerSearchEngine } from "@/infrastructure/search/worker-search-engine";
import { BrowserDeviceStorage } from "@/infrastructure/storage/browser-device-storage";
import { BackupService } from "@/modules/backup";
import { NoteDirectory, NoteSessions } from "@/modules/notes";
import { SearchService } from "@/modules/search";
import { InstallService, StorageService, type AppInstaller } from "@/modules/settings";
import { createDataServices, type DataOptions } from "./data-services";
import { APP_VERSION } from "./version";

/** Yang berbeda bila data di perangkat ini mengikuti sebuah server. */
export interface ServerLink extends DataOptions {
  /** Mengunduh lampiran yang belum ada di perangkat ini. */
  downloadFiles: () => Promise<void>;
}

/** Merakit semua service di atas database yang sudah terbuka. */
export async function createServices(
  db: Database,
  installer: AppInstaller,
  onError: (error: unknown) => void,
  server?: ServerLink,
) {
  const events = createEventBus<DomainEvent>(onError);
  connectTabs(events);
  const { searchSources, ...data } = await createDataServices(
    db,
    events,
    onError,
    server,
  );
  const sessions = new NoteSessions(data.notes, events, onError);

  return {
    ...data,
    events,
    sessions,
    directory: new NoteDirectory(data.notes, events, onError),
    backup: new BackupService({
      storage: new IdbBackupStorage(db),
      metadata: data.metadata,
      events,
      appVersion: APP_VERSION,
      workspaceCreatedAt: data.workspace.createdAt,
      isShared: server !== undefined,
      savePending: async () => {
        await sessions.flushAll();
        // Yang belum terunduh disebut di hasil backup, jadi kegagalannya tidak menghalangi.
        await server?.downloadFiles().catch(() => undefined);
      },
    }),
    search: new SearchService({
      engine: new WorkerSearchEngine(),
      sources: searchSources,
      events,
      onError,
    }),
    storage: new StorageService(new BrowserDeviceStorage(), data.metadata),
    install: new InstallService(installer, data.metadata),
    serviceWorker: new AppServiceWorker(),
  };
}

export type Services = Awaited<ReturnType<typeof createServices>>;
