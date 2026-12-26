import type { DomainEvent, EventBus } from "@/core/events";
import { InputError, NotFoundError } from "@/core/errors";
import type { ID, Transaction, TransactionRunner } from "@/core/types";
import { applyPatch, systemClock, type Clock, type Patch } from "@/core/utilities";
import { DOCUMENT_SCHEMA_VERSION, type Page } from "../model/page";
import { orderOf, PageTree, positionBetween } from "../model/page-tree";
import type { PageRelations, PageRepository } from "../model/page-repository";
import { attachmentIdsOf, EMPTY_DOCUMENT } from "../model/rich-text";

export type NewNote = Partial<
  Pick<Page, "title" | "content" | "tags" | "projectId" | "parentId">
>;
export type NoteProperties = Patch<Pick<Page, "pinned" | "archived" | "projectId">>;

/** Catatan dari program lain. */
export type ImportedNote = Pick<Page, "id" | "title" | "content" | "position"> &
  Pick<NewNote, "parentId"> & {
    createdAt?: number | undefined;
    updatedAt?: number | undefined;
  };

export interface NotePlace {
  /** Halaman yang akan memuatnya, atau `undefined` untuk tingkat teratas. */
  parentId: ID | undefined;
  /** Saudara yang akan berada tepat setelahnya, atau `undefined` untuk urutan terakhir. */
  before?: ID | undefined;
}

export interface NoteServiceDeps {
  workspaceId: ID;
  transactions: TransactionRunner;
  pages: PageRepository;
  relations: PageRelations;
  events: EventBus<DomainEvent>;
  clock?: Clock;
}

export class NoteService {
  readonly #deps: NoteServiceDeps;
  readonly #clock: Clock;

  constructor(deps: NoteServiceDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  get(id: ID): Promise<Page | undefined> {
    return this.#deps.pages.get(id);
  }

  /** Terbaru diubah lebih dulu. */
  async list(): Promise<Page[]> {
    return latestFirst(await this.#deps.pages.list());
  }

  /** Semua catatan dalam potongan, tanpa urutan tertentu. */
  batches(size: number): AsyncIterable<Page[]> {
    return this.#deps.pages.batches(size);
  }

  async listByProject(projectId: ID): Promise<Page[]> {
    return latestFirst(await this.#deps.pages.listByProject(projectId));
  }

  /** Seperti `list`, tetapi tanpa arsip dan hanya membaca sebanyak yang diperlukan. */
  listRecent(limit: number): Promise<Page[]> {
    return this.#deps.pages.listRecent(limit);
  }

  async create(input: NewNote = {}): Promise<Page> {
    const page = await this.#deps.pages.create(this.#newPage(input));
    this.#publishSaved(page.id);
    return page;
  }

  /** Menyimpan semuanya, atau tidak satu pun bila ada yang gagal. */
  async createAll(inputs: readonly ImportedNote[]): Promise<void> {
    const { transactions, pages } = this.#deps;
    await transactions.run(["pages"], async (tx) => {
      for (const input of inputs) {
        await pages.create(this.#newPage(input), tx);
      }
    });
    for (const { id } of inputs) this.#publishSaved(id);
  }

  /** Menyimpan `page` utuh. Gagal dengan `StaleWriteError` bila `rev`-nya sudah usang. */
  async save(page: Page): Promise<Page> {
    const saved = await this.#deps.pages.update(page);
    this.#publishSaved(page.id);
    return saved;
  }

  /**
   * Mengubah keterangan pada versi terbaru, tanpa perlu memegang isi catatan. Halaman di
   * dalamnya ikut diarsipkan dan ikut dipulihkan.
   */
  async update(id: ID, properties: NoteProperties): Promise<void> {
    const { transactions, pages } = this.#deps;
    const { archived } = properties;
    const within = await transactions.run(["pages"], async (tx) => {
      const page = await pages.get(id, tx);
      if (!page) throw new NotFoundError("pages", id);
      if (archived === undefined || archived === page.archived) {
        await pages.update(applyPatch(page, properties), tx);
        return [];
      }
      const followers = await this.#listWithin(id, tx);
      await pages.update(applyPatch(page, properties), tx);
      for (const follower of followers) await pages.annotate(follower, { archived }, tx);
      return followers;
    });
    for (const changed of [id, ...within]) this.#publishSaved(changed);
  }

  /** Memindahkan halaman beserta semua yang ada di dalamnya. */
  async move(id: ID, { parentId, before }: NotePlace): Promise<void> {
    const { transactions, pages } = this.#deps;
    const moved = await transactions.run(["pages"], async (tx) => {
      const all = await pages.list(tx);
      const page = all.find((candidate) => candidate.id === id);
      if (!page) throw new NotFoundError("pages", id);
      const tree = new PageTree(all.filter(({ archived }) => archived === page.archived));
      if (parentId !== undefined) {
        const parents = [parentId, ...tree.ancestorsOf(parentId).map((p) => p.id)];
        if (parents.includes(id)) {
          throw new InputError(
            "Halaman tidak dapat dipindahkan ke dalam dirinya sendiri atau ke halaman di dalamnya.",
          );
        }
        if (!tree.has(parentId)) throw new NotFoundError("pages", parentId);
      }

      const siblings = tree.childrenOf(parentId).filter((sibling) => sibling.id !== id);
      const found = siblings.findIndex((sibling) => sibling.id === before);
      const index = found < 0 ? siblings.length : found;
      const [previous, next] = [siblings[index - 1], siblings[index]];
      const position = positionBetween(previous, next, this.#clock());
      if (position !== undefined) {
        await pages.annotate(id, { parentId, position }, tx);
        return [id];
      }
      // Tidak ada tempat di antara keduanya, jadi semua saudaranya diberi nomor baru.
      const ordered = [...siblings.slice(0, index), page, ...siblings.slice(index)];
      const first = Math.floor(orderOf(ordered[0] ?? page));
      for (const [offset, sibling] of ordered.entries()) {
        const place = { position: first + offset, ...(sibling === page && { parentId }) };
        await pages.annotate(sibling.id, place, tx);
      }
      return ordered.map((sibling) => sibling.id);
    });
    for (const changed of moved) this.#publishSaved(changed);
  }

  /**
   * Menghapus catatan beserta halaman di dalamnya dan riwayatnya. Task dan lampiran dilepas,
   * bukan dihapus; lampiran yang tidak lagi dirujuk dibersihkan garbage collection.
   */
  async delete(id: ID): Promise<void> {
    const { transactions, pages, relations, events } = this.#deps;
    const stores = ["pages", "tasks", "attachments", "revisions"] as const;
    const { deleted, detached, released } = await transactions.run(stores, async (tx) => {
      const within = await this.#listWithin(id, tx);
      const tasks = new Set<ID>();
      const orphans = new Set<ID>();
      for (const pageId of [id, ...within]) {
        for (const taskId of await relations.detachTasks(pageId, tx)) tasks.add(taskId);
        await relations.detachAttachments(pageId, tx);
        await relations.deleteRevisions(pageId, tx);
        await pages.delete(pageId, tx);
      }
      for (const pageId of [id, ...within]) {
        for (const child of await relations.detachPages(pageId, tx)) orphans.add(child);
      }
      return { deleted: [id, ...within], detached: tasks, released: orphans };
    });
    for (const pageId of deleted) events.publish({ type: "page.deleted", id: pageId });
    for (const pageId of released) this.#publishSaved(pageId);
    for (const taskId of detached) events.publish({ type: "task.saved", id: taskId });
  }

  /** ID semua lampiran yang dirujuk isi catatan mana pun, termasuk yang diarsipkan. */
  async listAttachmentReferences(): Promise<ReadonlySet<ID>> {
    const references = new Set<ID>();
    for (const page of await this.#deps.pages.listStrict()) {
      for (const id of attachmentIdsOf(page.content)) references.add(id);
    }
    return references;
  }

  /**
   * Halaman di dalam `id` yang sama-sama aktif atau sama-sama diarsipkan, yaitu yang tampil
   * di dalamnya. Yang lain tidak boleh ikut berubah tanpa diketahui pengguna.
   */
  async #listWithin(id: ID, tx: Transaction): Promise<ID[]> {
    const { pages } = this.#deps;
    if (!(await pages.hasChildren(id, tx))) return [];
    const all = await pages.list(tx);
    const archived = all.find((page) => page.id === id)?.archived;
    const peers = all.filter((page) => page.archived === archived);
    return new PageTree(peers).descendantsOf(id).map((page) => page.id);
  }

  #newPage<T extends NewNote>(input: T) {
    return {
      title: "",
      content: EMPTY_DOCUMENT,
      tags: [],
      ...input,
      workspaceId: this.#deps.workspaceId,
      pinned: false,
      archived: false,
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
    };
  }

  #publishSaved(id: ID): void {
    this.#deps.events.publish({ type: "page.saved", id });
  }
}

const latestFirst = (pages: Page[]): Page[] =>
  pages.sort((a, b) => b.updatedAt - a.updatedAt);
