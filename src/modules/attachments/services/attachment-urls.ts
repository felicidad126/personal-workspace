import type { ID } from "@/core/types";
import type { AttachmentService } from "./attachment-service";

/**
 * Object URL untuk lampiran yang sedang ditampilkan. Setiap URL menahan blob di memori, jadi
 * `dispose` wajib dipanggil saat tampilannya ditutup.
 */
export class AttachmentUrls {
  readonly #attachments: AttachmentService;
  readonly #urls = new Map<ID, Promise<string | undefined>>();
  #isDisposed = false;

  constructor(attachments: AttachmentService) {
    this.#attachments = attachments;
  }

  /** `undefined` bila isinya tidak ada, atau tampilan sudah ditutup selama menunggu. */
  resolve(id: ID): Promise<string | undefined> {
    const existing = this.#urls.get(id);
    if (existing) return existing;
    const url = this.#create(id);
    this.#urls.set(id, url);
    return url;
  }

  dispose(): void {
    this.#isDisposed = true;
    for (const pending of this.#urls.values()) {
      void pending.then((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    }
    this.#urls.clear();
  }

  async #create(id: ID): Promise<string | undefined> {
    const blob = await this.#attachments.getBlob(id);
    return blob && !this.#isDisposed ? URL.createObjectURL(blob) : undefined;
  }
}
