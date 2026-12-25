import type { ID, Timestamp } from "@/core/types";
import type { BackupManifest, BackupStore, RecordCounts } from "./backup-format";

/** Kemajuan dari 0 sampai 1, atau `undefined` selama besarnya pekerjaan belum diketahui. */
export type OnProgress = (progress: number | undefined) => void;

export interface CreatedBackup {
  file: Blob;
  manifest: BackupManifest;
  /** Record yang tidak lolos skema, sehingga tidak dapat dipulihkan dan tidak disertakan. */
  invalidRecords: number;
  /** Lampiran yang isinya hilang atau gagal dibaca. Metadatanya tetap disertakan. */
  unreadableFiles: number;
}

/** Backup yang seluruh isinya sudah diperiksa. Hanya dibuat oleh `BackupStorage.open`. */
export interface OpenedBackup {
  readonly manifest: BackupManifest;
  readonly rows: Readonly<Record<BackupStore, readonly unknown[]>>;
  readAttachment(id: ID): Promise<{ blob: Blob; checksum: number }>;
}

/** Link dari record `store` ke `target` lewat `field`. */
export interface Link {
  store: BackupStore;
  field: string;
  target: ID;
}

export interface WorkspaceContents<Rows> {
  rows: Rows;
  /** ID lampiran yang isinya tersimpan. */
  fileIds: ReadonlySet<ID>;
  invalidRecords: number;
}

/** Akses ke seluruh isi workspace sekaligus, lintas modul. */
export interface BackupStorage<Rows> {
  count(): Promise<RecordCounts>;
  create(
    info: { appVersion: string; createdAt: Timestamp },
    onProgress: OnProgress,
  ): Promise<CreatedBackup>;
  /**
   * Membaca dan memeriksa seluruh isi file tanpa menyentuh database. Gagal dengan
   * `ImportError` bila ada bagian yang tidak dapat dipulihkan.
   */
  open(file: Blob, onProgress: OnProgress): Promise<OpenedBackup>;
  /**
   * Mengganti seluruh isi database. Bila gagal di titik mana pun, termasuk bila aplikasi
   * ditutup, isi yang lama tetap utuh. `metadata` menggantikan isi store metadata.
   */
  restore(
    backup: OpenedBackup,
    metadata: Readonly<Record<string, unknown>>,
    onProgress: OnProgress,
  ): Promise<void>;
  /** Membuang sisa restore yang terhenti. Dipanggil saat startup. */
  discardInterruptedRestore(): Promise<void>;
  readAll(): Promise<WorkspaceContents<Rows>>;
  /** Mengosongkan semua link itu dan mengembalikan ID record yang berubah. */
  detach(links: readonly Link[]): Promise<{ store: BackupStore; id: ID }[]>;
}
