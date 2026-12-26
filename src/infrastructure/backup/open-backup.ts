import { ImportError } from "@/core/errors";
import type { ID } from "@/core/types";
import {
  MAX_ATTACHMENT_BYTES,
  isAcceptedFile,
} from "@/modules/attachments/model/file-type";
import type { Attachment } from "@/modules/attachments/model/attachment";
import {
  ATTACHMENT_FOLDER,
  BACKUP_FORMAT_VERSION,
  BACKUP_STORES,
  backupManifestSchema,
  backupVersionSchema,
  DATA_FILES,
  MANIFEST_FILE,
  MAX_DATA_BYTES,
  type BackupManifest,
  type BackupStore,
} from "@/modules/backup/model/backup-format";
import type { OnProgress, OpenedBackup } from "@/modules/backup/model/backup-storage";
import { MIGRATIONS } from "../database/migrations";
import type { MigrationList } from "../database/migrations/migration";
import { keyOf } from "../database/observe-writes";
import { pause, ROW_SCHEMAS } from "./backup-rows";
import { migrateRows } from "./migrate-rows";
import { ZipReader, type ZipEntry } from "./zip-reader";

const ROWS_PER_BATCH = 100;

type RawRows = Record<BackupStore, unknown[]>;

/** Membaca dan memeriksa seluruh isi `file`. Database tidak disentuh. */
export async function openBackup(
  file: Blob,
  onProgress: OnProgress,
  migrations: MigrationList = MIGRATIONS,
): Promise<OpenedBackup> {
  onProgress(undefined);
  const zip = await ZipReader.open(file);
  const manifest = await readManifest(zip, migrations.length);
  const files = findAttachmentFiles(zip, manifest);
  const dataBytes = Object.values(DATA_FILES).reduce(
    (sum, name) => sum + (zip.entries.get(name)?.size ?? 0),
    0,
  );
  if (dataBytes > MAX_DATA_BYTES) throw damaged("Record di dalam backup terlalu besar");

  let raw = {} as RawRows;
  for (const store of BACKUP_STORES) raw[store] = await readRecords(zip, manifest, store);
  if (manifest.schemaVersion < migrations.length) {
    raw = await migrateRows(raw, manifest.schemaVersion, migrations);
  }
  const rows = {} as RawRows;
  for (const store of BACKUP_STORES) rows[store] = await validateRows(store, raw[store]);
  if (rows.workspaces.length === 0) throw damaged("Tidak ada workspace di dalam backup");
  const types = checkAttachments(rows.attachments as Attachment[], files);

  const totalBytes = manifest.attachments.reduce((sum, { size }) => sum + size, 0);
  let checkedBytes = 0;
  for (const entry of files.values()) {
    await zip.verify(entry, (chunk) => {
      checkedBytes += chunk.length;
      onProgress(checkedBytes / totalBytes);
    });
  }

  return {
    manifest,
    rows,
    async readAttachment(id) {
      const entry = files.get(id);
      const type = types.get(id);
      if (!entry || !type) throw damaged(`Lampiran ${id} tidak ada di dalam backup`);
      return { blob: await zip.readBlob(entry, type), checksum: entry.checksum };
    },
  };
}

const damaged = (message: string, cause?: unknown): ImportError =>
  new ImportError("damaged", message, { cause });

async function readManifest(
  zip: ZipReader,
  currentSchema: number,
): Promise<BackupManifest> {
  const entry = zip.entries.get(MANIFEST_FILE);
  if (!entry) throw new ImportError("not-a-backup", `${MANIFEST_FILE} tidak ada`);
  const raw = await readJson(zip, entry);

  const version = backupVersionSchema.safeParse(raw);
  if (!version.success) {
    throw new ImportError("not-a-backup", "Manifest tidak dikenal", {
      cause: version.error,
    });
  }
  const { backupFormatVersion, schemaVersion } = version.data;
  if (backupFormatVersion > BACKUP_FORMAT_VERSION || schemaVersion > currentSchema) {
    throw new ImportError(
      "newer-version",
      `Format ${backupFormatVersion}, skema ${schemaVersion}`,
    );
  }
  const manifest = backupManifestSchema.safeParse(raw);
  if (!manifest.success) throw damaged("Manifest tidak valid", manifest.error);
  return manifest.data;
}

/** File lampiran di dalam ZIP harus persis sama dengan daftar di manifest. */
function findAttachmentFiles(
  zip: ZipReader,
  { attachments }: BackupManifest,
): Map<ID, ZipEntry> {
  const files = new Map<ID, ZipEntry>();
  for (const { id, size } of attachments) {
    const entry = zip.entries.get(ATTACHMENT_FOLDER + id);
    if (entry?.size !== size || size > MAX_ATTACHMENT_BYTES) {
      throw damaged(`Lampiran ${id} tidak cocok dengan manifest`);
    }
    files.set(id, entry);
  }
  const names = [...zip.entries.keys()].filter(
    (name) => name.startsWith(ATTACHMENT_FOLDER) && !name.endsWith("/"),
  );
  if (files.size !== attachments.length || files.size !== names.length) {
    throw damaged("Daftar lampiran di manifest tidak cocok dengan isi ZIP");
  }
  return files;
}

async function readRecords(
  zip: ZipReader,
  { counts }: BackupManifest,
  store: BackupStore,
): Promise<unknown[]> {
  const entry = zip.entries.get(DATA_FILES[store]);
  // Skema lama bisa belum mengenal store ini; manifest-nya juga tidak menyebutkannya.
  const rows = entry ? await readJson(zip, entry) : [];
  if (!Array.isArray(rows) || rows.length !== (counts[store] ?? 0)) {
    throw damaged(`Jumlah ${store} tidak cocok dengan manifest`);
  }
  return rows as unknown[];
}

async function readJson(zip: ZipReader, entry: ZipEntry): Promise<unknown> {
  if (entry.size > MAX_DATA_BYTES) throw damaged(`${entry.name} terlalu besar`);
  const text = await zip.readText(entry);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw damaged(`${entry.name} bukan JSON`, error);
  }
}

async function validateRows(
  store: BackupStore,
  raw: readonly unknown[],
): Promise<unknown[]> {
  const rows: object[] = [];
  const keys = new Set<string>();
  for (const [index, item] of raw.entries()) {
    const result = ROW_SCHEMAS[store].safeParse(item);
    if (!result.success)
      throw damaged(`${store} ke-${index + 1} tidak valid`, result.error);
    const key = keyOf(result.data);
    if (keys.has(key)) throw damaged(`${store}/${key} ada dua kali`);
    keys.add(key);
    rows.push(result.data);
    if (index % ROWS_PER_BATCH === ROWS_PER_BATCH - 1) await pause();
  }
  return rows;
}

/** Setiap isi harus memiliki metadata, dan filenya memang boleh disimpan aplikasi. */
function checkAttachments(
  attachments: readonly Attachment[],
  files: ReadonlyMap<ID, ZipEntry>,
): Map<ID, string> {
  const types = new Map<ID, string>();
  for (const attachment of attachments) {
    if (!isAcceptedFile(attachment)) {
      throw damaged(`Nama atau jenis lampiran ${attachment.id} tidak didukung`);
    }
    types.set(attachment.id, attachment.mimeType);
  }
  for (const id of files.keys()) {
    if (!types.has(id)) throw damaged(`Lampiran ${id} tidak memiliki metadata`);
  }
  return types;
}
