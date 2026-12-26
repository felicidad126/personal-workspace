import type { DomainEvent, EventBus } from "@/core/events";
import { NotFoundError, StaleWriteError } from "@/core/errors";
import type { ID } from "@/core/types";
import { applyPatch, createStore, type Patch } from "@/core/utilities";
import { mergePages } from "../model/merge-pages";
import type { Page } from "../model/page";
import { AutosaveQueue, type SaveStatus } from "./autosave-queue";
import type { NoteProperties, NoteService } from "./note-service";

export type NoteEdit = Patch<
  Pick<Page, "title" | "content" | "tags" | "pinned" | "projectId">
>;

export interface NoteSessionState {
  /** Versi terkini, termasuk perubahan yang belum tersimpan. */
  page: Page;
  status: SaveStatus;
  /** Bertambah saat isi diganti dari luar editor, sehingga editor harus memuat ulang. */
  loadedVersion: number;
}

/** Satu catatan yang sedang diedit. Tetap hidup sampai semua perubahannya tersimpan. */
export class NoteSession {
  readonly #notes: NoteService;
  readonly #queue: AutosaveQueue;
  readonly #store;
  /** Versi di database yang menjadi dasar perubahan di sesi ini. */
  #base: Page;

  constructor(notes: NoteService, page: Page) {
    this.#notes = notes;
    this.#base = page;
    this.#store = createStore<NoteSessionState>({
      page,
      status: "saved",
      loadedVersion: 0,
    });
    this.#queue = new AutosaveQueue({
      save: () => this.#save(),
      onStatusChange: () => {
        this.#store.set({ status: this.#queue.status });
      },
    });
  }

  get state(): NoteSessionState {
    return this.#store.get();
  }

  get hasUnsavedChanges(): boolean {
    return this.#queue.isDirty;
  }

  /** Penyebab catatan belum tersimpan. */
  get error(): unknown {
    return this.#queue.error;
  }

  subscribe(listener: () => void): () => void {
    return this.#store.subscribe(listener);
  }

  edit(changes: NoteEdit): void {
    this.#store.set({ page: applyPatch(this.state.page, changes) });
    this.#queue.markDirty();
  }

  flush(): Promise<void> {
    return this.#queue.flush();
  }

  /** Mengganti isi sesi dengan versi di database dan membuang perubahan yang belum tersimpan. */
  async reload(): Promise<void> {
    const { id } = this.state.page;
    const latest = await this.#notes.get(id);
    if (!latest) throw new NotFoundError("pages", id);
    await this.#queue.discard();
    this.#replace(latest);
  }

  discard(): Promise<void> {
    return this.#queue.discard();
  }

  /** Menyesuaikan diri dengan perubahan yang mungkin berasal dari tab lain. */
  async onSavedElsewhere(): Promise<void> {
    if (!this.#isIdle()) return;
    const latest = await this.#notes.get(this.state.page.id);
    // Bila pengguna mulai mengedit selama menunggu, `rev` yang usang terdeteksi saat
    // menyimpan, jadi editannya tidak ditimpa di sini.
    if (!this.#isIdle()) return;
    if (latest && latest.rev > this.state.page.rev) this.#replace(latest);
  }

  onDeletedElsewhere(): void {
    this.#queue.stop(new NotFoundError("pages", this.state.page.id));
  }

  #isIdle(): boolean {
    return this.#queue.status === "saved";
  }

  #replace(page: Page): void {
    this.#base = page;
    this.#store.set({ page, loadedVersion: this.state.loadedVersion + 1 });
  }

  async #save(): Promise<void> {
    for (;;) {
      try {
        const saved = await this.#notes.save(this.state.page);
        this.#base = saved;
        // Isi tidak ikut diganti: pengguna bisa sudah mengubahnya selama penyimpanan berjalan.
        const { rev, updatedAt } = saved;
        this.#store.set({ page: { ...this.state.page, rev, updatedAt } });
        return;
      } catch (error) {
        if (!(error instanceof StaleWriteError) || !(await this.#mergeLatest())) {
          throw error;
        }
      }
    }
  }

  /**
   * Menyatukan perubahan di sesi ini dengan versi terbaru di database. Mengembalikan `false`
   * bila keduanya mengubah bagian yang sama, sehingga pengguna yang harus memilih.
   */
  async #mergeLatest(): Promise<boolean> {
    const latest = await this.#notes.get(this.#base.id);
    if (!latest) throw new NotFoundError("pages", this.#base.id);
    // Yang sedang diketik di sini selalu lebih baru daripada versi yang sudah tersimpan.
    const local = { ...this.state.page, updatedAt: latest.updatedAt };
    const { page, isConflict } = mergePages(this.#base, local, latest);
    if (isConflict) return false;
    this.#replace(page);
    this.#base = latest;
    return true;
  }
}

/** Semua sesi yang terbuka atau masih menyimpan perubahan. */
export class NoteSessions {
  readonly #notes: NoteService;
  readonly #sessions = new Map<ID, NoteSession>();
  readonly #onError: (error: unknown) => void;

  constructor(
    notes: NoteService,
    events: EventBus<DomainEvent>,
    onError: (error: unknown) => void,
  ) {
    this.#notes = notes;
    this.#onError = onError;
    events.subscribe("page.saved", ({ id }) => {
      this.#sessions.get(id)?.onSavedElsewhere().catch(this.#onError);
    });
    events.subscribe("page.deleted", ({ id }) => {
      this.#sessions.get(id)?.onDeletedElsewhere();
    });
  }

  get hasUnsavedChanges(): boolean {
    return [...this.#sessions.values()].some((session) => session.hasUnsavedChanges);
  }

  /** Melanjutkan sesi yang belum tersimpan, atau memuat catatan dari database. */
  async open(id: ID): Promise<NoteSession | undefined> {
    const existing = this.#sessions.get(id);
    if (existing) return existing;
    const page = await this.#notes.get(id);
    if (!page) return undefined;
    const session = this.#sessions.get(id) ?? new NoteSession(this.#notes, page);
    this.#sessions.set(id, session);
    return session;
  }

  /** Dipanggil saat halaman ditutup. Sesi yang belum tersimpan dipertahankan. */
  close(session: NoteSession): void {
    const { id } = session.state.page;
    if (!session.hasUnsavedChanges && this.#sessions.get(id) === session) {
      this.#sessions.delete(id);
    }
  }

  /** Menyimpan semua perubahan dan mengembalikan sesi yang gagal. */
  async flushAll(): Promise<NoteSession[]> {
    const pending = [...this.#sessions.values()].filter((s) => s.hasUnsavedChanges);
    const results = await Promise.allSettled(pending.map((session) => session.flush()));
    return pending.filter((_, index) => results[index]?.status === "rejected");
  }

  /** Untuk data yang sudah diganti seluruhnya: perubahan lama tidak boleh menimpanya. */
  async discardAll(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    await Promise.all(sessions.map((session) => session.discard()));
  }

  async update(id: ID, properties: NoteProperties): Promise<void> {
    const session = this.#sessions.get(id);
    if (!session) return this.#notes.update(id, properties);
    const { archived, ...edits } = properties;
    if (Object.keys(edits).length > 0) session.edit(edits);
    await session.flush();
    // Halaman di dalamnya ikut berubah, jadi tidak cukup lewat sesi catatan ini.
    if (archived !== undefined) await this.#notes.update(id, { archived });
  }

  /** `within` adalah halaman di dalamnya, yang ikut terhapus. */
  async delete(id: ID, within: readonly ID[] = []): Promise<void> {
    for (const deleted of [id, ...within]) {
      await this.#sessions.get(deleted)?.discard();
      this.#sessions.delete(deleted);
    }
    await this.#notes.delete(id);
  }

  /** Menyimpan versi di sesi sebagai catatan baru, untuk konflik yang tidak dapat disatukan. */
  async saveAsCopy(session: NoteSession): Promise<Page> {
    const { page } = session.state;
    const { title, content, tags, projectId, parentId } = page;
    const copy = await this.#notes.create({
      title,
      content,
      tags,
      ...(projectId && { projectId }),
      ...(parentId && { parentId }),
    });
    await session.discard();
    this.#sessions.delete(page.id);
    return copy;
  }
}
