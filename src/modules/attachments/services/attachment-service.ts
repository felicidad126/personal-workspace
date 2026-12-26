import type { EntityRepository, ID } from "@/core/types";
import { newId, systemClock, type Clock } from "@/core/utilities";
import type { Attachment } from "../model/attachment";
import type { AttachmentReferences } from "../model/attachment-references";
import type { AttachmentStore } from "../model/attachment-store";
import { inspectFile } from "../model/file-type";

/**
 * Umur minimum sebelum lampiran tanpa rujukan boleh dihapus. Melindungi lampiran yang
 * catatannya belum tersimpan dan penghapusan yang masih dapat di-undo.
 */
const GARBAGE_GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

export interface AttachmentServiceDeps {
  workspaceId: ID;
  attachments: EntityRepository<Attachment>;
  store: AttachmentStore;
  references: AttachmentReferences;
  /** Harus selesai sebelum lampiran tanpa rujukan boleh dihapus. */
  beforeCleanup?: () => Promise<void>;
  clock?: Clock;
}

export class AttachmentService {
  readonly #deps: AttachmentServiceDeps;
  readonly #clock: Clock;

  constructor(deps: AttachmentServiceDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  /** Menyimpan file. Blob ditulis lebih dulu agar metadata tidak pernah tanpa isi. */
  async add(
    file: File,
    { id = newId(), ...owner }: Pick<Attachment, "pageId"> & { id?: ID },
  ): Promise<Attachment> {
    const { name, mimeType } = inspectFile(file);
    const { workspaceId, attachments, store } = this.#deps;
    await store.put(id, new Blob([file], { type: mimeType }));
    try {
      return await attachments.create({
        ...owner,
        id,
        workspaceId,
        name,
        mimeType,
        size: file.size,
      });
    } catch (error) {
      await store.delete(id);
      throw error;
    }
  }

  list(): Promise<Attachment[]> {
    return this.#deps.attachments.list();
  }

  get(id: ID): Promise<Attachment | undefined> {
    return this.#deps.attachments.get(id);
  }

  getBlob(id: ID): Promise<Blob | undefined> {
    return this.#deps.store.get(id);
  }

  /**
   * Menghapus lampiran lama yang tidak dirujuk isi mana pun. Blob dihapus lebih dulu: bila
   * proses terhenti di tengah, metadatanya masih ada dan pembersihan berikutnya melanjutkan.
   */
  async collectGarbage(): Promise<{ count: number; bytes: number }> {
    const { attachments, store, references, beforeCleanup } = this.#deps;
    await beforeCleanup?.();
    const cutoff = this.#clock() - GARBAGE_GRACE_PERIOD_MS;
    const old = (await attachments.list()).filter(({ createdAt }) => createdAt < cutoff);
    if (old.length === 0) return { count: 0, bytes: 0 };

    const referenced = await references.listAttachmentReferences();
    const unused = old.filter(({ id }) => !referenced.has(id));
    for (const { id } of unused) {
      await store.delete(id);
      await attachments.delete(id);
    }
    return {
      count: unused.length,
      bytes: unused.reduce((total, { size }) => total + size, 0),
    };
  }
}
