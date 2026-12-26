import { PersistenceError } from "@/core/errors";
import { STORE_NAMES, type ID, type Timestamp } from "@/core/types";
import { BACKUP_STORES } from "@/modules/backup/model/backup-format";
import type { OnProgress, OpenedBackup } from "@/modules/backup/model/backup-storage";
import { SYNC_LINK_KEY } from "@/modules/sync/model/protocol";
import type { Database } from "../database/db";
import type { AttachmentBlob } from "../database/schema";
import { runTransaction, type IdbTransaction } from "../database/transaction";
import type { IdbAttachmentStore } from "../storage/idb-attachment-store";
import { crc32 } from "./crc32";

/** Ada selama lampiran dari backup ditulis; hilang bersama transaksi penggantian data. */
const IN_PROGRESS_KEY = "restoreInProgress";

interface RestoreOptions {
  db: Database;
  blobs: IdbAttachmentStore;
  backup: OpenedBackup;
  metadata: Readonly<Record<string, unknown>>;
  now: Timestamp;
  onProgress: OnProgress;
}

/**
 * Mengganti seluruh isi database dalam dua tahap:
 *
 * 1. Lampiran, bagian yang besar, ditulis satu per satu di samping data lama. ID-nya baru,
 *    jadi belum ada yang merujuknya dan data lama tidak berubah.
 * 2. Semua record diganti dalam satu transaksi. IndexedDB menjamin hasilnya seluruhnya baru
 *    atau seluruhnya lama, juga bila aplikasi ditutup di tengah jalan.
 */
export async function restoreBackup(options: RestoreOptions): Promise<void> {
  const { db, now } = options;
  await runTransaction(db, ["metadata"], "readwrite", (tx) =>
    (tx as IdbTransaction<"readwrite">)
      .objectStore("metadata")
      .put({ key: IN_PROGRESS_KEY, value: true, updatedAt: now }),
  );
  try {
    const replacements = await stageAttachments(options);
    await replaceEverything(options, replacements);
  } catch (error) {
    // Bila pembersihan juga gagal, tandanya tetap ada dan startup berikutnya mengulanginya.
    await discardInterruptedRestore(db).catch(() => undefined);
    throw error;
  }
}

/** Menghapus lampiran yang sempat ditulis oleh restore yang tidak selesai. */
export async function discardInterruptedRestore(db: Database): Promise<void> {
  if (!(await db.get("metadata", IN_PROGRESS_KEY))) return;
  const stores = ["attachments", "attachmentBlobs", "metadata"] as const;
  await runTransaction(db, stores, "readwrite", async (tx) => {
    const writable = tx as IdbTransaction<"readwrite">;
    const known = new Set(await writable.objectStore("attachments").getAllKeys());
    const files = writable.objectStore("attachmentBlobs");
    for (const id of await files.getAllKeys()) if (!known.has(id)) await files.delete(id);
    await writable.objectStore("metadata").delete(IN_PROGRESS_KEY);
  });
}

/** Mengembalikan isi yang harus menimpa lampiran ber-ID sama tetapi isinya berbeda. */
async function stageAttachments({
  db,
  blobs,
  backup,
  onProgress,
}: RestoreOptions): Promise<AttachmentBlob[]> {
  const { attachments } = backup.manifest;
  const existing = new Set(await db.getAllKeys("attachmentBlobs"));
  const replacements: AttachmentBlob[] = [];
  const totalBytes = attachments.reduce((sum, { size }) => sum + size, 0);
  let writtenBytes = 0;
  onProgress(0);

  for (const { id, size } of attachments) {
    const { blob, checksum } = await backup.readAttachment(id);
    if (!existing.has(id)) await blobs.put(id, blob);
    else if ((await checksumOf(blobs, id)) !== checksum) replacements.push({ id, blob });
    writtenBytes += size;
    onProgress(totalBytes === 0 ? 1 : writtenBytes / totalBytes);
  }
  onProgress(undefined);
  return replacements;
}

async function checksumOf(
  blobs: IdbAttachmentStore,
  id: ID,
): Promise<number | undefined> {
  try {
    const blob = await blobs.get(id);
    return blob && crc32(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return undefined;
  }
}

async function replaceEverything(
  { db, backup, metadata, now }: RestoreOptions,
  replacements: readonly AttachmentBlob[],
): Promise<void> {
  const wanted = new Set(backup.manifest.attachments.map(({ id }) => id));

  await runTransaction(db, STORE_NAMES, "readwrite", async (tx) => {
    const writable = tx as IdbTransaction<"readwrite">;
    for (const store of BACKUP_STORES) {
      const target = writable.objectStore(store);
      await target.clear();
      await putAll(target, backup.rows[store]);
    }

    const files = writable.objectStore("attachmentBlobs");
    await putAll(files, replacements);
    const stored = (await files.getAllKeys()) as ID[];
    const unwanted = stored.filter((id) => !wanted.has(id));
    await Promise.all(unwanted.map((id) => files.delete(id)));
    // Tab lain bisa menghapus lampiran di antara kedua tahap. Lebih baik batal daripada
    // menyimpan data yang lampirannya hilang.
    if (stored.length - unwanted.length !== wanted.size) {
      throw new PersistenceError("Lampiran yang sudah ditulis tidak lengkap");
    }

    const meta = writable.objectStore("metadata");
    // Tanpa ini, isi backup akan digabung dengan isi server, bukan menggantikannya.
    const syncLink: unknown = await meta.get(SYNC_LINK_KEY);
    await meta.clear();
    if (syncLink) await meta.put(syncLink);
    for (const [key, value] of Object.entries(metadata)) {
      await meta.put({ key, value, updatedAt: now });
    }
  });
}

/** `async` membuat kegagalan yang langsung dilempar `put` tetap tercatat bersama yang lain. */
const putAll = (
  store: { put: (value: unknown) => Promise<unknown> },
  rows: readonly unknown[],
): Promise<unknown> => Promise.all(rows.map(async (row) => store.put(row)));
