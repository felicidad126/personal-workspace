import type { EntityRepository, ID, Transaction } from "@/core/types";
import type { Page } from "./page";

export interface PageRepository extends EntityRepository<Page> {
  /**
   * Seperti `list`, tetapi gagal bila ada record yang tidak valid. Untuk keputusan yang
   * menghapus data: record yang dilewati diam-diam akan terlihat seperti tidak ada.
   */
  listStrict(): Promise<Page[]>;
  listByProject(projectId: ID): Promise<Page[]>;
  /** Yang tidak diarsipkan, terbaru diubah lebih dulu, paling banyak `limit`. */
  listRecent(limit: number): Promise<Page[]>;
}

/** Data milik modul lain yang menunjuk ke sebuah page. */
export interface PageRelations {
  /** Mengembalikan ID task yang dilepas. */
  detachTasks(pageId: ID, tx: Transaction): Promise<ID[]>;
  detachAttachments(pageId: ID, tx: Transaction): Promise<ID[]>;
  deleteRevisions(pageId: ID, tx: Transaction): Promise<void>;
}
