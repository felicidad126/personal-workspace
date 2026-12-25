import type {
  DeviceStorage,
  StorageStatus,
} from "@/modules/settings/model/device-storage";

/** `navigator.storage` tidak tersedia di luar secure context. */
function storageManager(): StorageManager | undefined {
  return (navigator as { storage?: StorageManager }).storage;
}

export class BrowserDeviceStorage implements DeviceStorage {
  async requestPersistence(): Promise<void> {
    await storageManager()?.persist();
  }

  async getStatus(): Promise<StorageStatus> {
    const manager = storageManager();
    if (!manager) return { persisted: false };
    const [persisted, { usage, quota }] = await Promise.all([
      manager.persisted(),
      manager.estimate(),
    ]);
    return {
      persisted,
      ...(usage !== undefined && { usage }),
      ...(quota !== undefined && { quota }),
    };
  }
}
