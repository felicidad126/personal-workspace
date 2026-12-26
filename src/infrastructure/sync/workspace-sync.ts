import { SyncError } from "@/core/errors";
import type { DomainEvent } from "@/core/events";
import type { ID } from "@/core/types";
import { createStore, newId, systemClock, type Clock } from "@/core/utilities";
import type { AttachmentStore } from "@/modules/attachments/model/attachment-store";
import {
  SYNC_DATABASE_NAME,
  SYNC_LINK_KEY,
  type PushResult,
} from "@/modules/sync/model/protocol";
import type { SyncController, SyncStatus } from "@/modules/sync/model/sync-status";
import type { Database } from "../database/db";
import { observeWrites } from "../database/observe-writes";
import {
  applyChanges,
  releaseDeleted,
  type Applied,
  type IncomingChange,
  type RowKey,
} from "./apply-changes";
import { exclusive } from "./exclusive";
import { FileSync } from "./file-sync";
import { LocalChanges, type LocalChange } from "./local-changes";
import type { SyncApi } from "./sync-api";
import { SyncStateStore, type Base, type SyncLink } from "./sync-store";

/** Mengumpulkan beberapa penyimpanan yang berdekatan menjadi satu permintaan. */
const PUSH_DELAY_MS = 300;
/** Berjaga-jaga bila pemberitahuan dari server tidak sampai. */
const POLL_MS = 60_000;
const RETRY_DELAYS_MS = [2000, 5000, 10_000];
const MAX_RETRY_DELAY_MS = 15_000;
/** Jarak terpendek antara dua pembukaan sambungan pemberitahuan. */
const REOPEN_DELAY_MS = 5000;

const MAX_BATCH_ROWS = 200;
const MAX_BATCH_CHARS = 2_000_000;
/** Konflik dapat terulang bila perangkat lain terus menulis; sisanya menunggu giliran. */
const MAX_ROUNDS = 5;

/** Lampiran terakhir, karena menunggu isinya; catatan yang memuatnya sudah lebih dulu. */
const PUSH_ORDER = [
  "databases",
  "projects",
  "pages",
  "tasks",
  "databaseRecords",
  "databaseViews",
  "revisions",
  "attachments",
];

export interface WorkspaceSyncOptions {
  db: Database;
  api: SyncApi;
  onError: (error: unknown) => void;
  stateName?: string;
  clock?: Clock;
}

export interface SyncListeners {
  /** Data di perangkat ini berubah karena perangkat lain. */
  onEvent: (event: DomainEvent) => void;
  /** Catatan yang diubah di dua tempat, sehingga kedua versinya disimpan. */
  onCopies: (titles: string[]) => void;
}

const idOf = ({ store, key }: RowKey): string => `${store}/${key}`;

/**
 * Menjaga data di perangkat ini sama dengan data di server. Aplikasi tetap membaca dan
 * menulis ke database di perangkat; perubahan dikirim dan diterima di belakangnya.
 */
export class WorkspaceSync implements SyncController {
  /** Pengganti koneksi database, agar setiap penulisan aplikasi diketahui. */
  readonly db: Database;
  readonly #raw: Database;
  readonly #api: SyncApi;
  readonly #state: SyncStateStore;
  readonly #name: string;
  readonly #clock: Clock;
  readonly #onError: (error: unknown) => void;
  readonly #files: FileSync;
  readonly #changes: LocalChanges;
  readonly #channel: BroadcastChannel;
  readonly #status = createStore<SyncStatus>({
    phase: "syncing",
    pending: 0,
    rejected: 0,
  });

  /** Versi yang ditolak server, agar tidak dikirim terus-menerus. */
  readonly #rejected = new Map<string, string>();
  #link: SyncLink | undefined;
  #listeners: SyncListeners | undefined;
  #isStarted = false;
  #running: Promise<void> = Promise.resolve();
  #queued: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #dueAt = Infinity;
  #failures = 0;
  #source: EventSource | undefined;
  readonly #stops: (() => void)[] = [];

  private constructor(options: WorkspaceSyncOptions, state: SyncStateStore) {
    const { db, api, onError, stateName, clock } = options;
    this.#raw = db;
    this.#api = api;
    this.#state = state;
    this.#name = stateName ?? SYNC_DATABASE_NAME;
    this.#clock = clock ?? systemClock;
    this.#onError = onError;
    this.#changes = new LocalChanges(db, state);
    this.#files = new FileSync({
      db,
      api,
      onError,
      onUploaded: () => {
        this.#request(0);
      },
    });
    this.#channel = new BroadcastChannel(this.#name);
    this.#channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      this.#onWritten(data as RowKey[] | "all");
    });
    this.db = observeWrites(db, (tx) => {
      const written: { store: string; key: ID }[] = [];
      let isCleared = false;
      tx.done.then(
        () => {
          if (written.length === 0 && !isCleared) return;
          const keys = isCleared ? "all" : written;
          this.#channel.postMessage(keys);
          this.#onWritten(keys);
        },
        () => undefined,
      );
      return ({ store, key }) => {
        if (key === undefined) isCleared = true;
        else written.push({ store, key });
      };
    });
  }

  static async open(options: WorkspaceSyncOptions): Promise<WorkspaceSync> {
    const state = await SyncStateStore.open(options.stateName);
    const sync = new WorkspaceSync(options, state);
    await sync.#loadLink();
    return sync;
  }

  get status(): SyncStatus {
    return this.#status.get();
  }

  /** Data di server sudah pernah diunduh seluruhnya, jadi aplikasi dapat dipakai offline. */
  get hasJoined(): boolean {
    return this.#link?.isComplete ?? false;
  }

  /** Lampiran yang isinya diunduh saat pertama kali diperlukan. */
  get attachments(): AttachmentStore {
    return this.#files;
  }

  subscribe(listener: () => void): () => void {
    return this.#status.subscribe(listener);
  }

  isSignedIn(): Promise<boolean> {
    return this.#api.isSignedIn();
  }

  async signIn(password: string): Promise<void> {
    await this.#api.signIn(password);
    this.#request(0);
  }

  async signOut({ removeData }: { removeData: boolean }): Promise<void> {
    await this.#api.signOut();
    this.#closeSource();
    this.#status.set({ phase: "signed-out" });
    if (!removeData) return;
    this.close();
    await this.#running;
    const { name } = this.#raw;
    this.#raw.close();
    this.#state.close();
    await Promise.all([deleteDatabase(name), deleteDatabase(this.#name)]);
  }

  /** Mengunduh semua data untuk pertama kali. Yang sudah ada di sini digabung dengannya. */
  async join(onProgress: (rows: number) => void): Promise<void> {
    await this.#exclusively(async () => {
      await this.#loadLink();
      let rows = 0;
      await this.#pull((count) => {
        rows += count;
        onProgress(rows);
      });
      await this.#updateLink({ isComplete: true });
    });
  }

  connect(listeners: SyncListeners): void {
    this.#listeners = listeners;
  }

  /** Mulai mengikuti perubahan di kedua sisi. */
  start(): void {
    this.#isStarted = true;
    const onVisibilityChange = () => {
      if (document.hidden) this.#closeSource();
      else this.#request(0);
    };
    const onOnline = () => {
      this.#failures = 0;
      this.#request(0);
    };
    const poll = setInterval(() => {
      if (!document.hidden) this.#request(0);
    }, POLL_MS);
    document.addEventListener("visibilitychange", onVisibilityChange);
    addEventListener("online", onOnline);
    this.#stops.push(() => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      removeEventListener("online", onOnline);
    });
    this.#request(0);
  }

  close(): void {
    for (const stop of this.#stops.splice(0)) stop();
    clearTimeout(this.#timer);
    this.#closeSource();
    this.#isStarted = false;
    this.#channel.close();
  }

  /** Mengirim dan menerima semuanya sekarang, termasuk lampiran. */
  async syncNow(): Promise<void> {
    await this.#pass();
    const before = this.#changes.count;
    await this.#files.exchange();
    if (before > 0) await this.#pass();
  }

  /** Mengunduh lampiran yang belum ada di sini, misalnya sebelum membuat backup. */
  async downloadFiles(): Promise<void> {
    await this.#files.exchange();
  }

  #onWritten(keys: { store: string; key: ID }[] | "all"): void {
    if (keys === "all") this.#changes.invalidate();
    else this.#changes.add(keys);
    if (keys === "all" || this.#changes.count > 0) this.#request(PUSH_DELAY_MS);
  }

  /** Menjadwalkan sinkronisasi; yang sudah dijadwalkan lebih awal tidak ditunda. */
  #request(delayMs: number): void {
    if (!this.#isStarted) return;
    const dueAt = Date.now() + delayMs;
    if (dueAt >= this.#dueAt) return;
    clearTimeout(this.#timer);
    this.#dueAt = dueAt;
    this.#timer = setTimeout(() => {
      this.#dueAt = Infinity;
      void this.#runInBackground();
    }, delayMs);
  }

  async #runInBackground(): Promise<void> {
    const wasFailing = this.status.phase === "failed";
    try {
      await this.#pass();
      this.#failures = 0;
      this.#openSource();
      // Lampiran besar tidak boleh menahan tulisan berikutnya.
      await this.#files.exchange();
    } catch (error) {
      const delay = document.hidden
        ? POLL_MS
        : (RETRY_DELAYS_MS[this.#failures] ?? MAX_RETRY_DELAY_MS);
      this.#failures += 1;
      this.#request(delay);
      const isExpected = error instanceof SyncError && error.problem !== "failed";
      if (!isExpected && !wasFailing) this.#onError(error);
    }
  }

  /** Satu putaran penuh. Permintaan selama putaran berjalan digabung menjadi satu putaran. */
  #pass(): Promise<void> {
    this.#queued ??= this.#running.then(() => {
      this.#queued = undefined;
      const pass = this.#exclusively(() => this.#synchronize());
      this.#running = pass.catch(() => undefined);
      return pass;
    });
    return this.#queued;
  }

  async #synchronize(): Promise<void> {
    try {
      await this.#loadLink();
      await this.#refresh();
      if (this.status.phase === "synced" && this.status.pending > 0) {
        this.#status.set({ phase: "syncing" });
      }
      const lastBackupAt = await this.#pull();
      await this.#push();
      const lastSyncedAt = this.#clock();
      await this.#updateLink({ isComplete: true, lastSyncedAt });
      this.#status.set({
        phase: this.status.pending > 0 ? "syncing" : "synced",
        lastSyncedAt,
        ...(lastBackupAt !== undefined && { lastBackupAt }),
      });
    } catch (error) {
      const problem = error instanceof SyncError ? error.problem : "failed";
      const isKnown =
        problem === "offline" || problem === "signed-out" || problem === "outdated";
      this.#status.set({ phase: isKnown ? problem : "failed" });
      throw error;
    }
  }

  /** Menerapkan semua perubahan dari perangkat lain. */
  async #pull(onProgress?: (rows: number) => void): Promise<number | undefined> {
    for (;;) {
      const link = this.#link;
      const reply = await this.#api.pull(link?.cursor ?? 0, link?.deviceId ?? newId());
      if (link?.serverId !== reply.serverId || reply.seq < link.cursor) {
        // Server ini belum pernah dikenal, atau datanya dimulai dari keadaan lain.
        await this.#startOver(reply.serverId);
        continue;
      }
      await this.#apply(reply.changes, reply.seq);
      this.#link = { ...link, cursor: reply.seq };
      onProgress?.(reply.changes.length);
      if (!reply.hasMore) return reply.lastBackupAt;
    }
  }

  async #push(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      await this.#refresh();
      const keys = await this.#sendable();
      if (keys.length === 0) return;
      for (let start = 0; start < keys.length; start += MAX_BATCH_ROWS) {
        const changes = await this.#changes.read(
          keys.slice(start, start + MAX_BATCH_ROWS),
        );
        for (const batch of splitBySize(changes)) await this.#send(batch);
      }
    }
    await this.#refresh();
  }

  async #sendable(): Promise<RowKey[]> {
    const added = this.#changes.keys.filter(({ store }) => store === "attachments");
    const waiting = await this.#files.awaitingUpload(added.map(({ key }) => key));
    const keys = this.#changes.keys.filter(
      (key) =>
        !this.#rejected.has(idOf(key)) &&
        !(key.store === "attachments" && waiting.has(key.key)),
    );
    return keys.sort((a, b) => PUSH_ORDER.indexOf(a.store) - PUSH_ORDER.indexOf(b.store));
  }

  async #send(changes: readonly LocalChange[]): Promise<void> {
    const link = this.#link;
    if (!link || changes.length === 0) return;
    this.#report(
      await releaseDeleted(
        this.#raw,
        changes.filter(({ row }) => row === null),
      ),
    );
    // Dicatat lebih dulu: bila jawabannya hilang lalu record ini dihapus, server tetap diberi tahu.
    await this.#state.save(
      changes.flatMap(({ store, key, row, isNew }) =>
        row && isNew
          ? [{ store, key, base: { store, key, seq: 0, stamp: "", row } }]
          : [],
      ),
    );
    const reply = await this.#api.push(
      {
        changes: changes.map(({ store, key, base, row }) => ({ store, key, base, row })),
      },
      link.deviceId,
    );
    if (reply.serverId !== link.serverId) {
      throw new SyncError("failed", "Server berganti selama sinkronisasi");
    }
    const saved: { store: RowKey["store"]; key: ID; base: Base | undefined }[] = [];
    const conflicts: IncomingChange[] = [];
    changes.forEach((change, index) => {
      const { store, key, row, stamp } = change;
      const result: PushResult | undefined = reply.results[index];
      if (result?.status === "saved") {
        const base = row ? { store, key, seq: result.seq, stamp, row } : undefined;
        saved.push({ store, key, base });
      } else if (result?.status === "conflict") {
        const { seq, row: remote, isOwn } = result;
        conflicts.push({ store, key, seq, row: remote, isOwn });
      } else {
        this.#rejected.set(idOf(change), stamp);
        this.#onError(
          new SyncError("failed", `Ditolak server: ${result?.message ?? ""}`),
        );
      }
    });
    await this.#state.save(saved);
    if (conflicts.length > 0) await this.#apply(conflicts);
  }

  async #apply(changes: readonly IncomingChange[], cursor?: number): Promise<void> {
    this.#report(
      await applyChanges(this.#raw, this.#state, changes, this.#onError, cursor),
    );
  }

  #report({ touched, events, copies }: Applied): void {
    this.#changes.add(touched);
    for (const event of events) this.#listeners?.onEvent(event);
    if (copies.length > 0) this.#listeners?.onCopies(copies);
  }

  async #refresh(): Promise<void> {
    await this.#changes.refresh();
    if (this.#rejected.size > 0) {
      const rejected = this.#changes.keys.filter((key) => this.#rejected.has(idOf(key)));
      const current = new Map(
        (await this.#changes.read(rejected)).map((change) => [
          idOf(change),
          change.stamp,
        ]),
      );
      for (const [id, stamp] of this.#rejected) {
        if (current.get(id) !== stamp) this.#rejected.delete(id);
      }
    }
    const rejected = this.#rejected.size;
    const pending = this.#changes.count - rejected;
    const { status } = this;
    if (status.pending !== pending || status.rejected !== rejected) {
      this.#status.set({ pending, rejected });
    }
  }

  /** Tab lain bisa sudah memperbarui catatan sinkronisasi di antara dua putaran. */
  async #loadLink(): Promise<void> {
    const link = await this.#state.link();
    const marker = await this.#raw.get("metadata", SYNC_LINK_KEY);
    // Data yang dibuat ulang tidak boleh dikira sebagai penghapusan semuanya.
    const current = link && marker?.value === link.deviceId ? link : undefined;
    if (current?.deviceId !== this.#link?.deviceId) {
      this.#changes.invalidate();
      this.#files.reset();
    }
    this.#link = current;
    if (current?.lastSyncedAt !== undefined && this.status.lastSyncedAt === undefined) {
      this.#status.set({ lastSyncedAt: current.lastSyncedAt });
    }
  }

  async #startOver(serverId: string): Promise<void> {
    const link = { serverId, deviceId: newId(), cursor: 0, isComplete: false };
    await this.#state.startOver(link);
    await this.#raw.put("metadata", {
      key: SYNC_LINK_KEY,
      value: link.deviceId,
      updatedAt: this.#clock(),
    });
    await this.#loadLink();
  }

  async #updateLink(changes: Partial<SyncLink>): Promise<void> {
    await this.#state.updateLink(changes);
    if (this.#link) this.#link = { ...this.#link, ...changes };
  }

  #exclusively<T>(work: () => Promise<T>): Promise<T> {
    return exclusive(`${this.#name}-pass`, work);
  }

  /** Hanya tab yang terlihat yang mendengarkan, agar tidak menghabiskan jatah sambungan. */
  #openSource(): void {
    if (!this.#isStarted || document.hidden || !this.#link) return;
    if (this.#source && this.#source.readyState !== EventSource.CLOSED) return;
    const openedAt = Date.now();
    this.#source = this.#api.listen(this.#link.deviceId, (seq) => {
      if (seq > (this.#link?.cursor ?? 0)) this.#request(0);
    });
    // Pemberitahuan selama sambungannya putus tidak dikirim ulang.
    this.#source.addEventListener("open", () => {
      this.#request(0);
    });
    // Sinkronisasi berikutnya mencari tahu sebabnya, lalu membukanya lagi. Ada jeda, karena
    // proxy tertentu selalu memutus sambungan yang panjang.
    this.#source.addEventListener("error", () => {
      this.#closeSource();
      this.#request(Math.max(0, REOPEN_DELAY_MS - (Date.now() - openedAt)));
    });
  }

  #closeSource(): void {
    this.#source?.close();
    this.#source = undefined;
  }
}

/** Satu catatan yang sangat panjang tetap dikirim, tetapi sendirian. */
function* splitBySize(changes: readonly LocalChange[]): Generator<LocalChange[]> {
  let batch: LocalChange[] = [];
  let size = 0;
  for (const change of changes) {
    const length = JSON.stringify(change.row).length;
    if (batch.length > 0 && size + length > MAX_BATCH_CHARS) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(change);
    size += length;
  }
  if (batch.length > 0) yield batch;
}

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => {
      resolve();
    };
    request.onerror = () => {
      reject(request.error ?? new Error(`Database ${name} gagal dihapus`));
    };
  });
