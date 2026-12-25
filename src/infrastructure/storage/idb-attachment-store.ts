import { PersistenceError } from "@/core/errors";
import type { ID } from "@/core/types";
import type { AttachmentStore } from "@/modules/attachments/model/attachment-store";
import type { Database } from "../database/db";
import type { AttachmentBlob } from "../database/schema";
import { runTransaction, type IdbTransaction } from "../database/transaction";

const STORE = "attachmentBlobs";

export class IdbAttachmentStore implements AttachmentStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async put(id: ID, blob: Blob): Promise<void> {
    await this.#write((tx) =>
      tx.objectStore(STORE).add({ id, blob } satisfies AttachmentBlob),
    );
    if (!(await this.#isReadable(id, blob.size))) {
      await this.delete(id);
      throw new PersistenceError(
        `Blob ${id} tersimpan tetapi tidak dapat dibaca kembali`,
      );
    }
  }

  get(id: ID): Promise<Blob | undefined> {
    return runTransaction(this.#db, [STORE], "readonly", async (tx) => {
      const row = (await tx.objectStore(STORE).get(id)) as AttachmentBlob | undefined;
      return row?.blob;
    });
  }

  delete(id: ID): Promise<void> {
    return this.#write((tx) => tx.objectStore(STORE).delete(id));
  }

  /** Safari pernah menyimpan blob yang ukurannya benar tetapi isinya gagal dibaca. */
  async #isReadable(id: ID, expectedSize: number): Promise<boolean> {
    try {
      const stored = await this.get(id);
      return (await stored?.arrayBuffer())?.byteLength === expectedSize;
    } catch {
      return false;
    }
  }

  #write(work: (tx: IdbTransaction<"readwrite">) => Promise<unknown>): Promise<void> {
    return runTransaction(this.#db, [STORE], "readwrite", async (tx) => {
      await work(tx as IdbTransaction<"readwrite">);
    });
  }
}
