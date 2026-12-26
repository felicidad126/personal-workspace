import {
  BackupTooLargeError,
  FileRejectedError,
  ImportError,
  InputError,
  NotFoundError,
  PersistenceError,
  QuotaError,
  SchemaVersionError,
  StaleWriteError,
  SyncError,
  ValidationError,
  type SyncProblem,
} from "@/core/errors";

const FILE_REJECTIONS: Record<FileRejectedError["reason"], string> = {
  empty: "kosong, jadi tidak ditambahkan.",
  "too-large": "terlalu besar. Pilih file yang lebih kecil.",
  unsupported: "tidak didukung. Pilih jenis file lain.",
};

const IMPORT_REJECTIONS: Record<ImportError["reason"], string> = {
  "not-a-backup":
    "File ini bukan backup Personal Workspace. Pilih file ZIP yang dibuat lewat tombol “Buat backup”.",
  damaged:
    "File backup ini rusak atau isinya sudah diubah. Unduh ulang file itu atau pakai backup lain.",
  "newer-version":
    "Backup ini dibuat oleh versi aplikasi yang lebih baru. Perbarui aplikasi, lalu coba lagi.",
};

const SYNC_PROBLEMS: Record<SyncProblem, string> = {
  offline:
    "Server tidak dapat dihubungi. Periksa sambungan perangkat ini ke server, lalu coba lagi.",
  "signed-out": "Perangkat ini sudah keluar dari server. Masuk lagi untuk melanjutkan.",
  "wrong-password": "Kata sandi salah. Periksa lagi, lalu coba sekali lagi.",
  "too-many-attempts":
    "Terlalu banyak percobaan yang salah. Tunggu 15 menit, lalu coba lagi.",
  outdated:
    "Versi aplikasi ini berbeda dengan versi server. Muat ulang halaman, lalu coba lagi.",
  failed: "Server gagal memproses permintaan ini. Coba lagi sebentar lagi.",
};

/** Pesan untuk pengguna: apa yang terjadi dan apa yang bisa dilakukan. */
export function describeError(error: unknown): string {
  if (error instanceof InputError) return error.message;
  if (error instanceof QuotaError) {
    return "Penyimpanan perangkat penuh, jadi perubahan terakhir belum tersimpan. Kosongkan ruang, lalu coba lagi.";
  }
  if (error instanceof SchemaVersionError) {
    return "Data di perangkat ini dibuat oleh versi aplikasi yang lebih baru. Muat ulang halaman untuk memakai versi terbaru.";
  }
  if (error instanceof PersistenceError) {
    return "Penyimpanan di perangkat ini gagal diakses. Muat ulang halaman, lalu coba lagi.";
  }
  if (error instanceof StaleWriteError) {
    return "Data ini sudah diubah di tempat lain. Muat ulang untuk melihat versi terbaru.";
  }
  if (error instanceof NotFoundError) {
    return "Data ini tidak ditemukan. Mungkin sudah dihapus di tempat lain.";
  }
  if (error instanceof ValidationError) {
    return "Ada data yang tidak dapat dibaca karena isinya tidak sesuai format.";
  }
  if (error instanceof FileRejectedError) {
    return `“${error.fileName}” ${FILE_REJECTIONS[error.reason]}`;
  }
  if (error instanceof SyncError) return SYNC_PROBLEMS[error.problem];
  if (error instanceof ImportError) return IMPORT_REJECTIONS[error.reason];
  if (error instanceof BackupTooLargeError) {
    return "Data ini terlalu besar untuk satu file backup. Hapus lampiran yang tidak diperlukan, lalu coba lagi.";
  }
  return "Terjadi kesalahan yang tidak terduga. Muat ulang halaman bila aplikasi tidak merespons.";
}
