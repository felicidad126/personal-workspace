import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import { omitKey } from "@/core/utilities";
import { titleOf, type Page } from "../model/page";
import { PageTree } from "../model/page-tree";
import type { NoteService } from "./note-service";

/** Keterangan sebuah catatan tanpa isinya. */
export type NoteEntry = Pick<
  Page,
  | "id"
  | "title"
  | "tags"
  | "archived"
  | "pinned"
  | "projectId"
  | "parentId"
  | "position"
  | "createdAt"
  | "rev"
>;

/** Pembacaannya dibagi agar halaman lain tetap dapat dipakai selama memuat. */
const BATCH_SIZE = 200;

/** Judul, tag, dan susunan semua catatan, selalu terkini. Satu untuk seluruh aplikasi. */
export class NoteDirectory {
  readonly #notes: NoteService;
  readonly #entries = new Map<ID, NoteEntry>();
  readonly #listeners = new Set<() => void>();
  readonly #trees = new Map<boolean, PageTree<NoteEntry>>();
  /** Yang dihapus selama memuat bisa masih ada di potongan yang sudah dibaca. */
  readonly #deleted = new Set<ID>();
  #loading: Promise<void> | undefined;
  #isLoaded = false;

  constructor(
    notes: NoteService,
    events: EventBus<DomainEvent>,
    onError: (error: unknown) => void,
  ) {
    this.#notes = notes;
    events.subscribe("page.saved", ({ id }) => {
      this.#refresh(id).catch(onError);
    });
    events.subscribe("page.deleted", ({ id }) => {
      this.#deleted.add(id);
      this.#entries.delete(id);
      this.#notify();
    });
  }

  get isLoaded(): boolean {
    return this.#isLoaded;
  }

  /** Dibaca sekali; panggilan berikutnya menunggu pembacaan yang sama. */
  load(): Promise<void> {
    this.#loading ??= this.#readAll().catch((error: unknown) => {
      this.#loading = undefined;
      throw error;
    });
    return this.#loading;
  }

  get(id: ID): NoteEntry | undefined {
    return this.#entries.get(id);
  }

  /** `undefined` bila catatannya tidak ada. */
  title(id: ID): string | undefined {
    const page = this.#entries.get(id);
    return page && titleOf(page);
  }

  tags(): string[] {
    const tags = [...this.#entries.values()].flatMap((entry) => entry.tags);
    return [...new Set(tags)].sort();
  }

  /** Susunan semua catatan aktif, atau semua yang diarsipkan. */
  tree(archived = false): PageTree<NoteEntry> {
    let tree = this.#trees.get(archived);
    if (!tree) {
      const entries = [...this.#entries.values()];
      tree = new PageTree(entries.filter((entry) => entry.archived === archived));
      this.#trees.set(archived, tree);
    }
    return tree;
  }

  /** Judul halaman yang memuatnya, misalnya `Rumah / Dapur`. Kosong di tingkat teratas. */
  pathOf(id: ID): string {
    const tree = this.tree(this.#entries.get(id)?.archived);
    return tree.ancestorsOf(id).map(titleOf).join(" / ");
  }

  /** Catatan aktif yang judulnya memuat `query`. */
  search(query: string): { id: ID; title: string }[] {
    const needle = query.trim().toLowerCase();
    return [...this.#entries.values()]
      .filter(({ archived }) => !archived)
      .map((page) => ({ id: page.id, title: titleOf(page) }))
      .filter(({ title }) => title.toLowerCase().includes(needle));
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async #readAll(): Promise<void> {
    for await (const pages of this.#notes.batches(BATCH_SIZE)) {
      for (const page of pages) this.#remember(page);
    }
    this.#deleted.clear();
    this.#isLoaded = true;
    this.#notify();
  }

  async #refresh(id: ID): Promise<void> {
    const page = await this.#notes.get(id);
    if (!page) return;
    const known = this.#entries.get(id);
    this.#deleted.delete(id);
    this.#remember(page);
    // Setiap ketikan menyimpan catatan, tetapi hampir selalu hanya isinya yang berubah.
    const entry = this.#entries.get(id);
    if (known && entry && isSameEntry(known, entry)) return;
    this.#notify();
  }

  #remember(page: Page): void {
    const { id, rev } = page;
    if (this.#deleted.has(id) || (this.#entries.get(id)?.rev ?? 0) > rev) return;
    // Tanpa isinya, yang bisa berukuran besar.
    this.#entries.set(id, omitKey(page, "content"));
  }

  #notify(): void {
    this.#trees.clear();
    for (const listener of this.#listeners) listener();
  }
}

/** `rev` naik pada setiap penyimpanan, jadi tidak ikut dibandingkan. */
const isSameEntry = (a: NoteEntry, b: NoteEntry): boolean =>
  a.title === b.title &&
  a.archived === b.archived &&
  a.pinned === b.pinned &&
  a.projectId === b.projectId &&
  a.parentId === b.parentId &&
  a.position === b.position &&
  JSON.stringify(a.tags) === JSON.stringify(b.tags);
