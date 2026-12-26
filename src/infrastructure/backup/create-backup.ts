import { BackupTooLargeError } from "@/core/errors";
import type { ID, Timestamp } from "@/core/types";
import type { Attachment } from "@/modules/attachments/model/attachment";
import {
  ATTACHMENT_FOLDER,
  BACKUP_FORMAT_VERSION,
  BACKUP_STORES,
  DATA_FILES,
  MANIFEST_FILE,
  MAX_DATA_BYTES,
  type BackupManifest,
  type BackupStore,
  type RecordCounts,
} from "@/modules/backup/model/backup-format";
import type { CreatedBackup, OnProgress } from "@/modules/backup/model/backup-storage";
import type { Database } from "../database/db";
import { keyOf } from "../database/observe-writes";
import { runTransaction, type IdbTransaction } from "../database/transaction";
import type { IdbAttachmentStore } from "../storage/idb-attachment-store";
import { ROW_SCHEMAS } from "./backup-rows";
import { ZipWriter } from "./zip-writer";

/** Potongan kecil menjaga UI tetap bebas selama ribuan record dikompresi. */
const ROWS_PER_BATCH = 100;

interface CreateBackupOptions {
  db: Database;
  blobs: IdbAttachmentStore;
  info: { appVersion: string; createdAt: Timestamp };
  onProgress: OnProgress;
}

/** Menulis seluruh workspace ke satu file ZIP. */
export async function createBackup({
  db,
  blobs,
  info,
  onProgress,
}: CreateBackupOptions): Promise<CreatedBackup> {
  onProgress(undefined);
  const zip = new ZipWriter(info.createdAt);
  const { counts, attachments, invalidRecords } = await writeRecords(db, zip);

  const totalBytes = attachments.reduce((sum, { size }) => sum + size, 0);
  let writtenBytes = 0;
  const written: BackupManifest["attachments"] = [];
  for (const { id } of attachments) {
    const content = await readContent(blobs, id);
    if (!content) continue;
    await zip.addBytes(ATTACHMENT_FOLDER + id, content);
    written.push({ id, size: content.length });
    writtenBytes += content.length;
    onProgress(Math.min(writtenBytes / totalBytes, 1));
  }

  const manifest: BackupManifest = {
    ...info,
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: db.version,
    counts,
    attachments: written,
  };
  const file = zip.addText(MANIFEST_FILE);
  file.write(JSON.stringify(manifest, null, 2));
  file.end();

  return {
    file: zip.finish(),
    manifest,
    invalidRecords,
    unreadableFiles: attachments.length - written.length,
  };
}

/**
 * Semua store dibaca dalam satu transaksi, sehingga hasilnya keadaan pada satu saat walaupun
 * tab lain sedang menulis. Di dalamnya tidak boleh ada penantian selain ke IndexedDB.
 */
function writeRecords(db: Database, zip: ZipWriter) {
  return runTransaction(db, BACKUP_STORES, "readonly", async (tx) => {
    const counts = {} as RecordCounts;
    const attachments: Attachment[] = [];
    let invalidRecords = 0;
    let bytes = 0;

    for (const store of BACKUP_STORES) {
      const file = zip.addText(DATA_FILES[store]);
      let count = 0;
      file.write("[");
      for await (const batch of batchesOf(tx, store)) {
        const valid = batch.filter((row) => ROW_SCHEMAS[store].safeParse(row).success);
        invalidRecords += batch.length - valid.length;
        if (store === "attachments") attachments.push(...(valid as Attachment[]));
        if (valid.length === 0) continue;
        const text = valid.map((row) => JSON.stringify(row)).join(",\n");
        bytes += file.write(count === 0 ? text : `,\n${text}`);
        count += valid.length;
        // Batas yang sama berlaku saat restore, jadi file yang lebih besar tidak berguna.
        if (bytes > MAX_DATA_BYTES) {
          throw new BackupTooLargeError(`Record melewati ${MAX_DATA_BYTES} byte`);
        }
      }
      file.write("]\n");
      file.end();
      counts[store] = count;
    }
    return { counts, attachments, invalidRecords };
  });
}

async function* batchesOf(
  tx: IdbTransaction,
  store: BackupStore,
): AsyncGenerator<object[]> {
  let range: IDBKeyRange | undefined;
  for (;;) {
    const rows = (await tx.objectStore(store).getAll(range, ROWS_PER_BATCH)) as object[];
    if (rows.length > 0) yield rows;
    const last = rows.at(-1);
    if (!last || rows.length < ROWS_PER_BATCH) return;
    range = IDBKeyRange.lowerBound(keyOf(last), true);
  }
}

/** Satu lampiran yang rusak tidak boleh menggagalkan backup seluruh data lain. */
async function readContent(
  blobs: IdbAttachmentStore,
  id: ID,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    const blob = await blobs.get(id);
    return blob && new Uint8Array(await blob.arrayBuffer());
  } catch {
    return undefined;
  }
}
