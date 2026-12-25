import { z } from "@/core/validation";
import { idSchema, timestampSchema, type StoreName } from "@/core/types";

/** Dinaikkan bila susunan file di dalam ZIP berubah. */
export const BACKUP_FORMAT_VERSION = 1;

export const MANIFEST_FILE = "manifest.json";
export const ATTACHMENT_FOLDER = "attachments/";

/**
 * Store yang isinya dicadangkan dan nama filenya. `attachmentBlobs` disimpan sebagai satu
 * file per lampiran, dan `metadata` dibuat ulang saat restore.
 */
export const DATA_FILES = {
  workspaces: "data/workspaces.json",
  pages: "data/pages.json",
  tasks: "data/tasks.json",
  projects: "data/projects.json",
  databases: "data/databases.json",
  databaseRecords: "data/database-records.json",
  databaseViews: "data/database-views.json",
  attachments: "data/attachments.json",
  revisions: "data/revisions.json",
  settings: "data/settings.json",
} as const satisfies Partial<Record<StoreName, string>>;

export type BackupStore = keyof typeof DATA_FILES;
export const BACKUP_STORES = Object.keys(DATA_FILES) as BackupStore[];

/** Batas semua record bersama-sama: masih muat di memori dan dalam satu string. */
export const MAX_DATA_BYTES = 256_000_000;

const countSchema = z.number().int().nonnegative();

/** Dibaca lebih dulu, karena field lain boleh berbeda pada format yang lebih baru. */
export const backupVersionSchema = z.object({
  backupFormatVersion: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
});

export const backupManifestSchema = backupVersionSchema.extend({
  appVersion: z.string(),
  createdAt: timestampSchema,
  counts: z.partialRecord(
    z.enum(BACKUP_STORES as [BackupStore, ...BackupStore[]]),
    countSchema,
  ),
  attachments: z.array(z.object({ id: idSchema, size: countSchema })),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;

export type RecordCounts = Record<BackupStore, number>;
