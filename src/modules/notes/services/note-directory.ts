import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import { titleOf, type Page } from "../model/page";
import type { NoteService } from "./note-service";

type NoteEntry = Pick<Page, "id" | "title" | "tags" | "archived">;

/** Judul dan tag semua catatan, selalu terkini, untuk tautan dan saran tag. */
export class NoteDirectory {
  readonly #notes: NoteService;
  readonly #entries = new Map<ID, NoteEntry>();
  readonly #listeners = new Set<() => void>();
  readonly #unsubscribe: (() => void)[];

  constructor(
    notes: NoteService,
    events: EventBus<DomainEvent>,
    onError: (error: unknown) => void,
  ) {
    this.#notes = notes;
    this.#unsubscribe = [
      events.subscribe("page.saved", ({ id }) => {
        this.#refresh(id).catch(onError);
      }),
      events.subscribe("page.deleted", ({ id }) => {
        this.#entries.delete(id);
        this.#notify();
      }),
    ];
  }

  async load(): Promise<void> {
    for (const page of await this.#notes.list()) this.#remember(page);
    this.#notify();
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

  dispose(): void {
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
    this.#listeners.clear();
  }

  async #refresh(id: ID): Promise<void> {
    const page = await this.#notes.get(id);
    if (!page) return;
    this.#remember(page);
    this.#notify();
  }

  #remember({ id, title, tags, archived }: NoteEntry): void {
    this.#entries.set(id, { id, title, tags, archived });
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
