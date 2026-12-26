/** Dasar semua error yang boleh melewati batas layer. */
export abstract class AppError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Data tidak lolos skema. */
export class ValidationError extends AppError {}

/** Isian pengguna ditolak. Pesannya ditulis untuk pengguna dan boleh ditampilkan apa adanya. */
export class InputError extends AppError {}

export class NotFoundError extends AppError {
  constructor(
    readonly store: string,
    readonly id: string,
  ) {
    super(`${store}/${id} tidak ditemukan`);
  }
}

/** Data di database lebih baru daripada yang dipegang pemanggil. */
export class StaleWriteError extends AppError {
  constructor(
    readonly store: string,
    readonly id: string,
    readonly expectedRev: number,
    readonly actualRev: number,
  ) {
    super(`${store}/${id} sudah di rev ${actualRev}, write membawa rev ${expectedRev}`);
  }
}

/** Kegagalan IndexedDB atau penyimpanan lain. */
export class PersistenceError extends AppError {}

/** Storage penuh. */
export class QuotaError extends PersistenceError {}

/** Database di perangkat dibuat oleh versi aplikasi yang lebih baru. */
export class SchemaVersionError extends PersistenceError {}

/** File dari pengguna ditolak sebelum diproses. */
export class FileRejectedError extends AppError {
  constructor(
    readonly fileName: string,
    readonly reason: "empty" | "too-large" | "unsupported",
  ) {
    super(`File ${fileName} ditolak: ${reason}`);
  }
}

/** Backup ditolak sebelum database disentuh. */
export class ImportError extends AppError {
  constructor(
    readonly reason: "not-a-backup" | "damaged" | "newer-version",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Data tidak muat dalam satu file backup. */
export class BackupTooLargeError extends AppError {}

export type SyncProblem =
  /** Server tidak dapat dihubungi. */
  | "offline"
  | "signed-out"
  | "wrong-password"
  | "too-many-attempts"
  /** Aplikasi ini dan server tidak memakai versi yang cocok. */
  | "outdated"
  | "failed";

/** Permintaan ke server sinkronisasi gagal. Data di perangkat ini tidak terpengaruh. */
export class SyncError extends AppError {
  constructor(
    readonly problem: SyncProblem,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
