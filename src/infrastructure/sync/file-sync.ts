import { QuotaError, SyncError } from "@/core/errors";
import type { ID } from "@/core/types";
import type { Attachment } from "@/modules/attachments/model/attachment";
import type { AttachmentStore } from "@/modules/attachments/model/attachment-store";
import type { Database } from "../database/db";
import { IdbAttachmentStore } from "../storage/idb-attachment-store";
import type { SyncApi } from "./sync-api";

interface FileSyncOptions {
  db: Database;
  api: SyncApi;
  /** Dipanggil setelah satu lampiran sampai di server, agar metadatanya dapat dikirim. */
  onUploaded: () => void;
  onError: (error: unknown) => void;
}

/** Memindahkan isi lampiran, satu per satu dan terpisah dari data lain yang kecil. */
export class FileSync implements AttachmentStore {
  readonly #db: Database;
  readonly #api: SyncApi;
  readonly #local: IdbAttachmentStore;
  readonly #options: FileSyncOptions;
  /** Lampiran yang diketahui ada di server; dibaca sekali lalu diperbarui sendiri. */
  #remote: Promise<Set<ID>> | undefined;
  readonly #downloads = new Map<ID, Promise<Blob | undefined>>();
  /** Tidak dicoba lagi di belakang layar sampai aplikasi dibuka ulang. */
  readonly #skipped = new Set<ID>();
  #isFull = false;
  #running: Promise<void> | undefined;

  constructor(options: FileSyncOptions) {
    this.#options = options;
    this.#db = options.db;
    this.#api = options.api;
    this.#local = new IdbAttachmentStore(options.db);
  }

  put(id: ID, blob: Blob): Promise<void> {
    return this.#local.put(id, blob);
  }

  delete(id: ID): Promise<void> {
    return this.#local.delete(id);
  }

  /** Mengunduh isinya bila belum ada di perangkat ini. */
  async get(id: ID): Promise<Blob | undefined> {
    return (await this.#local.get(id)) ?? this.#download(id);
  }

  /** Lampiran di `ids` yang harus diunggah sebelum metadatanya dikirim. */
  async awaitingUpload(ids: readonly ID[]): Promise<Set<ID>> {
    if (ids.length === 0) return new Set();
    const [remote, local] = await Promise.all([this.#remoteFiles(), this.#localFiles()]);
    return new Set(ids.filter((id) => local.has(id) && !remote.has(id)));
  }

  /** Melupakan isi server, misalnya karena servernya berganti. */
  reset(): void {
    this.#remote = undefined;
  }

  /** Mengunggah dan mengunduh sampai kedua sisi lengkap. */
  exchange(): Promise<void> {
    this.#running ??= this.#exchange().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #exchange(): Promise<void> {
    let isFresh = !this.#remote;
    for (;;) {
      const [known, local, remote] = await Promise.all([
        this.#db.getAllKeys("attachments"),
        this.#localFiles(),
        this.#remoteFiles(),
      ]);
      const wanted = known.filter((id) => !this.#skipped.has(id));
      const lost = wanted.filter((id) => !local.has(id) && !remote.has(id));
      if (lost.length > 0) {
        // Perangkat lain bisa mengunggahnya setelah daftar itu dibaca.
        if (isFresh) for (const id of lost) this.#skipped.add(id);
        else this.#remote = undefined;
        isFresh = true;
        continue;
      }
      const upload = wanted.find((id) => local.has(id) && !remote.has(id));
      if (upload) {
        await this.#upload(upload, remote);
        continue;
      }
      const download = wanted.find((id) => !local.has(id) && remote.has(id));
      if (!download || this.#isFull) return;
      try {
        await this.#download(download);
        if (!(await this.#localFiles()).has(download)) this.#skipped.add(download);
      } catch (error) {
        if (error instanceof SyncError) throw error;
        this.#skipped.add(download);
        this.#options.onError(error);
      }
    }
  }

  async #upload(id: ID, remote: Set<ID>): Promise<void> {
    const blob = await this.#local.get(id);
    try {
      if (blob) await this.#api.uploadFile(id, blob);
      remote.add(id);
      this.#options.onUploaded();
    } catch (error) {
      // Hanya kegagalan untuk file ini sendiri yang boleh dilewati.
      if (!(error instanceof SyncError) || error.problem !== "failed") throw error;
      this.#skipped.add(id);
      this.#options.onError(error);
    }
  }

  #download(id: ID): Promise<Blob | undefined> {
    const existing = this.#downloads.get(id);
    if (existing) return existing;
    const download = this.#fetch(id).finally(() => {
      this.#downloads.delete(id);
    });
    this.#downloads.set(id, download);
    return download;
  }

  async #fetch(id: ID): Promise<Blob | undefined> {
    const attachment: Attachment | undefined = await this.#db.get("attachments", id);
    const content = attachment && (await this.#api.downloadFile(id));
    if (!content) return undefined;
    const blob = new Blob([content], { type: attachment.mimeType });
    try {
      await this.#local.put(id, blob);
    } catch (error) {
      // Tetap dapat ditampilkan sekarang, hanya tidak tersedia saat offline.
      if (error instanceof QuotaError) this.#isFull = true;
      else if (!(await this.#localFiles()).has(id)) this.#options.onError(error);
    }
    return blob;
  }

  async #localFiles(): Promise<Set<ID>> {
    return new Set(await this.#db.getAllKeys("attachmentBlobs"));
  }

  #remoteFiles(): Promise<Set<ID>> {
    this.#remote ??= this.#api.listFiles().catch((error: unknown) => {
      this.#remote = undefined;
      throw error;
    });
    return this.#remote;
  }
}
