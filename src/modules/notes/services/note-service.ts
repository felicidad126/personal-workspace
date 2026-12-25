import type { DomainEvent, EventBus } from "@/core/events";
import { NotFoundError } from "@/core/errors";
import type { ID, TransactionRunner } from "@/core/types";
import { applyPatch, type Patch } from "@/core/utilities";
import { DOCUMENT_SCHEMA_VERSION, type Page } from "../model/page";
import type { PageRelations, PageRepository } from "../model/page-repository";
import { attachmentIdsOf, EMPTY_DOCUMENT } from "../model/rich-text";

export type NewNote = Partial<Pick<Page, "title" | "content" | "tags" | "projectId">>;
export type NoteProperties = Patch<Pick<Page, "pinned" | "archived" | "projectId">>;

export interface NoteServiceDeps {
  workspaceId: ID;
  transactions: TransactionRunner;
  pages: PageRepository;
  relations: PageRelations;
  events: EventBus<DomainEvent>;
}

export class NoteService {
  readonly #deps: NoteServiceDeps;

  constructor(deps: NoteServiceDeps) {
    this.#deps = deps;
  }

  get(id: ID): Promise<Page | undefined> {
    return this.#deps.pages.get(id);
  }

  /** Terbaru diubah lebih dulu. */
  async list(): Promise<Page[]> {
    return latestFirst(await this.#deps.pages.list());
  }

  async listByProject(projectId: ID): Promise<Page[]> {
    return latestFirst(await this.#deps.pages.listByProject(projectId));
  }

  /** Seperti `list`, tetapi tanpa arsip dan hanya membaca sebanyak yang diperlukan. */
  listRecent(limit: number): Promise<Page[]> {
    return this.#deps.pages.listRecent(limit);
  }

  async create(input: NewNote = {}): Promise<Page> {
    const page = await this.#deps.pages.create({
      title: "",
      content: EMPTY_DOCUMENT,
      tags: [],
      ...input,
      workspaceId: this.#deps.workspaceId,
      pinned: false,
      archived: false,
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
    });
    this.#publishSaved(page.id);
    return page;
  }

  /** Menyimpan `page` utuh. Gagal dengan `StaleWriteError` bila `rev`-nya sudah usang. */
  async save(page: Page): Promise<Page> {
    const saved = await this.#deps.pages.update(page);
    this.#publishSaved(page.id);
    return saved;
  }

  /** Mengubah keterangan pada versi terbaru, tanpa perlu memegang isi catatan. */
  async update(id: ID, properties: NoteProperties): Promise<void> {
    const { transactions, pages } = this.#deps;
    await transactions.run(["pages"], async (tx) => {
      const page = await pages.get(id, tx);
      if (!page) throw new NotFoundError("pages", id);
      await pages.update(applyPatch(page, properties), tx);
    });
    this.#publishSaved(id);
  }

  /**
   * Menghapus catatan beserta riwayatnya. Task dan lampiran dilepas, bukan dihapus; lampiran
   * yang tidak lagi dirujuk dibersihkan garbage collection.
   */
  async delete(id: ID): Promise<void> {
    const { transactions, pages, relations, events } = this.#deps;
    const stores = ["pages", "tasks", "attachments", "revisions"] as const;
    const taskIds = await transactions.run(stores, async (tx) => {
      const detached = await relations.detachTasks(id, tx);
      await relations.detachAttachments(id, tx);
      await relations.deleteRevisions(id, tx);
      await pages.delete(id, tx);
      return detached;
    });
    events.publish({ type: "page.deleted", id });
    for (const taskId of taskIds) events.publish({ type: "task.saved", id: taskId });
  }

  /** ID semua lampiran yang dirujuk isi catatan mana pun, termasuk yang diarsipkan. */
  async listAttachmentReferences(): Promise<ReadonlySet<ID>> {
    const references = new Set<ID>();
    for (const page of await this.#deps.pages.listStrict()) {
      for (const id of attachmentIdsOf(page.content)) references.add(id);
    }
    return references;
  }

  #publishSaved(id: ID): void {
    this.#deps.events.publish({ type: "page.saved", id });
  }
}

const latestFirst = (pages: Page[]): Page[] =>
  pages.sort((a, b) => b.updatedAt - a.updatedAt);
