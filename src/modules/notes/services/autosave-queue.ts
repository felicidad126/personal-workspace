import { NotFoundError, StaleWriteError } from "@/core/errors";

/**
 * - `dirty`: ada perubahan yang menunggu disimpan.
 * - `retrying`: penyimpanan gagal dan akan dicoba lagi otomatis.
 * - `failed`: percobaan otomatis habis; menunggu perubahan baru atau `flush`.
 * - `conflict`: versi di database bukan lagi versi yang diedit. Mencoba lagi tidak menolong.
 */
export type SaveStatus =
  "saved" | "dirty" | "saving" | "retrying" | "failed" | "conflict";

export interface AutosaveOptions {
  /** Menyimpan keadaan terkini. Tidak pernah dipanggil bersamaan. */
  save: () => Promise<void>;
  onStatusChange: () => void;
  delayMs?: number;
  retryDelaysMs?: readonly number[];
}

/** Menyimpan perubahan satu entity secara berurutan, dengan jeda dan percobaan ulang. */
export class AutosaveQueue {
  readonly #save: () => Promise<void>;
  readonly #onStatusChange: () => void;
  readonly #delayMs: number;
  readonly #retryDelaysMs: readonly number[];

  #status: SaveStatus = "saved";
  #error: unknown;
  /** Nomor perubahan terakhir, dan nomor perubahan yang sudah commit. */
  #changed = 0;
  #committed = 0;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;

  constructor({
    save,
    onStatusChange,
    delayMs = 500,
    retryDelaysMs = [1000, 2000, 4000, 8000],
  }: AutosaveOptions) {
    this.#save = save;
    this.#onStatusChange = onStatusChange;
    this.#delayMs = delayMs;
    this.#retryDelaysMs = retryDelaysMs;
  }

  get status(): SaveStatus {
    return this.#status;
  }

  /** Penyebab status `retrying`, `failed`, atau `conflict`. */
  get error(): unknown {
    return this.#error;
  }

  get isDirty(): boolean {
    return this.#changed !== this.#committed;
  }

  markDirty(): void {
    this.#changed += 1;
    // Save yang berjalan mengambil perubahan ini sesudahnya, dan jadwal percobaan ulang
    // tidak digeser agar mengetik tidak memicu percobaan beruntun.
    if (["saving", "retrying", "conflict"].includes(this.#status)) return;
    this.#failures = 0;
    this.#setStatus("dirty");
    this.#schedule(this.#delayMs);
  }

  /**
   * Menyimpan perubahan yang tertunda sekarang juga. Gagal bila satu percobaan itu gagal;
   * percobaan ulang otomatis tetap berjalan.
   */
  flush(): Promise<void> {
    if (!this.isDirty) return Promise.resolve();
    if (this.#status === "conflict") return Promise.reject(this.#error as Error);
    this.#running ??= this.#drain().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  /** Berhenti menyimpan karena versi yang diedit tidak ada lagi di database. */
  stop(error: NotFoundError): void {
    clearTimeout(this.#timer);
    this.#error = error;
    this.#setStatus("conflict");
  }

  /** Membuang perubahan yang belum tersimpan dan menunggu save yang sedang berjalan. */
  async discard(): Promise<void> {
    clearTimeout(this.#timer);
    this.#committed = this.#changed;
    await this.#running?.catch(() => undefined);
    clearTimeout(this.#timer);
    this.#committed = this.#changed;
    this.#failures = 0;
    this.#error = undefined;
    this.#setStatus("saved");
  }

  async #drain(): Promise<void> {
    clearTimeout(this.#timer);
    try {
      while (this.isDirty) {
        this.#setStatus("saving");
        const target = this.#changed;
        await this.#save();
        this.#committed = Math.max(this.#committed, target);
        this.#failures = 0;
        this.#error = undefined;
      }
      this.#setStatus("saved");
    } catch (error) {
      this.#onFailure(error);
      throw error;
    }
  }

  #onFailure(error: unknown): void {
    this.#error = error;
    if (error instanceof StaleWriteError || error instanceof NotFoundError) {
      this.#setStatus("conflict");
      return;
    }
    const delay = this.#retryDelaysMs[this.#failures];
    this.#failures += 1;
    if (delay === undefined) {
      this.#failures = 0;
      this.#setStatus("failed");
      return;
    }
    this.#setStatus("retrying");
    this.#schedule(delay);
  }

  #schedule(delayMs: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      // Kegagalannya sudah tercatat di `status` dan `error`.
      this.flush().catch(() => undefined);
    }, delayMs);
  }

  #setStatus(status: SaveStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#onStatusChange();
  }
}
