export interface StorageStatus {
  /** Browser tidak akan menghapus data secara otomatis. */
  persisted: boolean;
  /** Perkiraan pemakaian dalam byte, bila browser menyediakannya. */
  usage?: number;
  /** Perkiraan batas dalam byte, bila browser menyediakannya. */
  quota?: number;
}

/** Penyimpanan browser milik aplikasi ini secara keseluruhan. */
export interface DeviceStorage {
  /** Meminta browser agar tidak menghapus data secara otomatis. */
  requestPersistence(): Promise<void>;
  getStatus(): Promise<StorageStatus>;
}
