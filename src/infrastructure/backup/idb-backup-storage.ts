import { InputError } from "@/core/errors";
import type { ID, Timestamp } from "@/core/types";
import { systemClock, type Clock } from "@/core/utilities";
import {
  BACKUP_STORES,
  type BackupStore,
  type RecordCounts,
} from "@/modules/backup/model/backup-format";
import type {
  BackupStorage,
  CreatedBackup,
  Link,
  OnProgress,
  OpenedBackup,
  WorkspaceContents,
} from "@/modules/backup/model/backup-storage";
import type { Database } from "../database/db";
import { runTransaction, type IdbTransaction } from "../database/transaction";
import { IdbAttachmentStore } from "../storage/idb-attachment-store";
import { ROW_SCHEMAS, type WorkspaceRows } from "./backup-rows";
import { createBackup } from "./create-backup";
import { openBackup } from "./open-backup";
import { discardInterruptedRestore, restoreBackup } from "./restore-backup";

const RESTORE_LOCK = "personal-workspace-restore";

export class IdbBackupStorage implements BackupStorage<WorkspaceRows> {
  readonly #db: Database;
  readonly #blobs: IdbAttachmentStore;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock = systemClock) {
    this.#db = db;
    this.#blobs = new IdbAttachmentStore(db);
    this.#clock = clock;
  }

  count(): Promise<RecordCounts> {
    return runTransaction(this.#db, BACKUP_STORES, "readonly", async (tx) => {
      const counts = {} as RecordCounts;
      for (const store of BACKUP_STORES)
        counts[store] = await tx.objectStore(store).count();
      return counts;
    });
  }

  create(
    info: { appVersion: string; createdAt: Timestamp },
    onProgress: OnProgress,
  ): Promise<CreatedBackup> {
    return createBackup({ db: this.#db, blobs: this.#blobs, info, onProgress });
  }

  open(file: Blob, onProgress: OnProgress): Promise<OpenedBackup> {
    return openBackup(file, onProgress);
  }

  async restore(
    backup: OpenedBackup,
    metadata: Readonly<Record<string, unknown>>,
    onProgress: OnProgress,
  ): Promise<void> {
    const isFree = await withRestoreLock(() =>
      restoreBackup({
        db: this.#db,
        blobs: this.#blobs,
        backup,
        metadata,
        now: this.#clock(),
        onProgress,
      }),
    );
    if (!isFree) {
      throw new InputError(
        "Tab lain sedang memulihkan backup. Tunggu sampai selesai, lalu coba lagi.",
      );
    }
  }

  async discardInterruptedRestore(): Promise<void> {
    // Bila kuncinya sedang dipakai, restore itu masih berjalan di tab lain.
    await withRestoreLock(() => discardInterruptedRestore(this.#db));
  }

  readAll(): Promise<WorkspaceContents<WorkspaceRows>> {
    const stores = [...BACKUP_STORES, "attachmentBlobs"] as const;
    return runTransaction(this.#db, stores, "readonly", async (tx) => {
      const rows = {} as Record<BackupStore, unknown[]>;
      let invalidRecords = 0;
      for (const store of BACKUP_STORES) {
        const raw = (await tx.objectStore(store).getAll()) as unknown[];
        rows[store] = raw.filter((row) => ROW_SCHEMAS[store].safeParse(row).success);
        invalidRecords += raw.length - rows[store].length;
      }
      const fileIds = new Set(
        (await tx.objectStore("attachmentBlobs").getAllKeys()) as ID[],
      );
      return { rows: rows as WorkspaceRows, fileIds, invalidRecords };
    });
  }

  detach(links: readonly Link[]): Promise<{ store: BackupStore; id: ID }[]> {
    const stores = [...new Set(links.map(({ store }) => store))];
    if (stores.length === 0) return Promise.resolve([]);
    return runTransaction(this.#db, stores, "readwrite", async (tx) => {
      const changed: { store: BackupStore; id: ID }[] = [];
      for (const store of stores) {
        const target = (tx as IdbTransaction<"readwrite">).objectStore(store);
        const broken = links.filter((link) => link.store === store);
        for (const raw of (await target.getAll()) as { id: ID; rev: number }[]) {
          const row: Record<string, unknown> & { id: ID; rev: number } = { ...raw };
          const fields = broken.filter(({ field, target: id }) => row[field] === id);
          if (fields.length === 0) continue;
          for (const { field } of fields) Reflect.deleteProperty(row, field);
          await target.put({ ...row, rev: row.rev + 1 });
          changed.push({ store, id: row.id });
        }
      }
      return changed;
    });
  }
}

/**
 * Menjalankan `work` bila tidak ada tab lain yang memegang kunci restore, dan mengembalikan
 * apakah itu terjadi. Web Locks hanya tersedia di secure context.
 */
async function withRestoreLock(work: () => Promise<void>): Promise<boolean> {
  const { locks } = navigator as { locks?: LockManager };
  if (!locks) {
    await work();
    return true;
  }
  return locks.request(RESTORE_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await work();
    return true;
  });
}
