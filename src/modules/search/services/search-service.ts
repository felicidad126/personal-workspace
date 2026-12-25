import type { DomainEvent, DomainEventType, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import { createStore, type Store } from "@/core/utilities";
import type {
  SearchDocument,
  SearchEngine,
  SearchQuery,
  SearchResult,
} from "../model/search-document";

/** Asal dokumen dari satu modul. Disediakan `app`, agar modul ini tidak mengenal modul lain. */
export interface SearchSource {
  /**
   * Semua dokumen, dalam potongan. Tidak boleh menunggu hal lain di antara membaca dan
   * menghasilkan potongannya, supaya salinan lama tidak menyusul perubahan yang lebih baru.
   */
  batches: () => AsyncIterable<SearchDocument[]>;
  get: (id: ID) => Promise<SearchDocument | undefined>;
  savedEvent: Exclude<DomainEventType, "workspace.restored">;
  deletedEvent: Exclude<DomainEventType, "workspace.restored">;
}

export interface SearchState {
  /** Hasil belum lengkap selama index masih dibangun. */
  isIndexing: boolean;
  /** Bertambah setiap kali isi index berubah. */
  version: number;
}

export interface SearchServiceDeps {
  engine: SearchEngine;
  sources: readonly SearchSource[];
  events: EventBus<DomainEvent>;
  onError: (error: unknown) => void;
}

/** Menjaga index tetap sesuai data, dan menjawab pencarian. */
export class SearchService {
  readonly state: Store<SearchState> = createStore<SearchState>({
    isIndexing: true,
    version: 0,
  });
  readonly #deps: SearchServiceDeps;
  /** Perubahan diterapkan berurutan, agar penghapusan tidak didahului salinan lama. */
  #updates = Promise.resolve();
  #rebuildCount = 0;
  #hasFailed = false;

  constructor(deps: SearchServiceDeps) {
    this.#deps = deps;
  }

  /** Mulai mengikuti perubahan data dan membangun index. Dipanggil sekali. */
  start(): void {
    const { sources, events } = this.#deps;
    for (const source of sources) {
      events.subscribe(source.savedEvent, ({ id }) => {
        this.#update(id, source);
      });
      events.subscribe(source.deletedEvent, ({ id }) => {
        this.#enqueue(() => this.#deps.engine.remove(id));
      });
    }
    events.subscribe("workspace.restored", () => {
      this.#startRebuild();
    });
    this.#startRebuild();
  }

  /** Hasilnya sudah mencakup semua perubahan yang disimpan sebelum pemanggilan ini. */
  async query(query: SearchQuery): Promise<SearchResult> {
    await this.#updates;
    return this.#deps.engine.query(query);
  }

  #startRebuild(): void {
    this.#rebuild().catch(this.#deps.onError);
  }

  async #rebuild(): Promise<void> {
    const { engine, sources } = this.#deps;
    const count = ++this.#rebuildCount;
    this.state.set({ isIndexing: true });
    await engine.rebuild();
    for (const source of sources) {
      for await (const documents of source.batches()) {
        // Data dipulihkan lagi dari backup; pembangunan yang lebih baru sudah berjalan.
        if (count !== this.#rebuildCount) return;
        await engine.upsert(documents);
      }
    }
    if (count === this.#rebuildCount) this.#publishChange({ isIndexing: false });
  }

  #update(id: ID, source: SearchSource): void {
    this.#enqueue(async () => {
      const document = await source.get(id);
      await (document
        ? this.#deps.engine.upsert([document])
        : this.#deps.engine.remove(id));
    });
  }

  #enqueue(update: () => Promise<void>): void {
    this.#updates = this.#updates.then(async () => {
      try {
        await update();
        this.#publishChange();
      } catch (error) {
        // Worker yang berhenti menggagalkan setiap perubahan berikutnya; cukup sekali.
        if (!this.#hasFailed) this.#deps.onError(error);
        this.#hasFailed = true;
      }
    });
  }

  #publishChange(changes: Partial<SearchState> = {}): void {
    this.state.set({ ...changes, version: this.state.get().version + 1 });
  }
}
