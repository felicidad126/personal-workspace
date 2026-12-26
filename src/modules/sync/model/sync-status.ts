import type { Timestamp } from "@/core/types";
import type { SyncProblem } from "@/core/errors";

export interface SyncStatus {
  phase:
    | "syncing"
    | "synced"
    | Extract<SyncProblem, "offline" | "signed-out" | "outdated" | "failed">;
  /** Banyaknya data di perangkat ini yang belum sampai di server. */
  pending: number;
  /** Data yang ditolak server dan tidak akan dikirim lagi sebelum diubah. */
  rejected: number;
  lastSyncedAt?: Timestamp;
  /** Backup otomatis terakhir di server. */
  lastBackupAt?: Timestamp;
}

/** Yang dapat dilakukan tampilan terhadap sinkronisasi. */
export interface SyncController {
  readonly status: SyncStatus;
  subscribe(listener: () => void): () => void;
  syncNow(): Promise<void>;
  signIn(password: string): Promise<void>;
  /** Keluar dari server. Data di perangkat ini tetap ada kecuali `removeData`. */
  signOut(options: { removeData: boolean }): Promise<void>;
}
