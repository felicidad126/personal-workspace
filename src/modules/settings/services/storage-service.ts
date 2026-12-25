import { createStore } from "@/core/utilities";
import type { DeviceStorage, StorageStatus } from "../model/device-storage";
import type { KeyValueRepository } from "../model/key-value";

export class StorageService {
  readonly #device: DeviceStorage;
  readonly #metadata: KeyValueRepository;
  readonly #state = createStore<{ status?: StorageStatus }>({});

  constructor(device: DeviceStorage, metadata: KeyValueRepository) {
    this.#device = device;
    this.#metadata = metadata;
  }

  /** `undefined` sampai pemeriksaan pertama selesai. */
  get status(): StorageStatus | undefined {
    return this.#state.get().status;
  }

  subscribe(listener: () => void): () => void {
    return this.#state.subscribe(listener);
  }

  async refresh(): Promise<StorageStatus> {
    const status = await this.#device.getStatus();
    this.#state.set({ status });
    return status;
  }

  /**
   * Meminta penyimpanan persisten bila belum diberikan. Dipanggil setiap startup karena izin
   * dapat hilang, dan browser dapat baru memberikannya setelah aplikasi sering dipakai.
   */
  async ensurePersistent(): Promise<void> {
    const before = await this.refresh();
    if (!before.persisted) {
      await this.#device.requestPersistence();
      await this.refresh();
    }
    await this.#metadata.set("storagePersisted", this.status?.persisted ?? false);
  }
}
