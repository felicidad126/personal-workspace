import { ValidationError } from "@/core/errors";
import type { DomainEvent } from "@/core/events";
import type { ID, StoreName, Transaction } from "@/core/types";
import {
  SYNC_STORES,
  type RemoteChange,
  type SyncStore,
} from "@/modules/sync/model/protocol";
import { ROW_SCHEMAS } from "../backup/backup-rows";
import type { Database } from "../database/db";
import type { Row } from "../database/observe-writes";
import {
  IdbRecordRepository,
  IdbViewRepository,
} from "../database/repositories/database-repositories";
import { IdbEntityRepository } from "../database/repositories/entity-repository";
import { IdbPageRelations } from "../database/repositories/page-repository";
import { IdbProjectRelations } from "../database/repositories/project-relations";
import { eventOf } from "../database/row-events";
import { runTransaction, type IdbTransaction } from "../database/transaction";
import { hasSameContent, reconcile, type Outcome } from "./reconcile";
import { stampOf, type Base, type SyncStateStore } from "./sync-store";

export interface RowKey {
  store: SyncStore;
  key: ID;
}

export interface IncomingChange extends RemoteChange {
  /** Versi ini dikirim perangkat ini sendiri, jadi tidak ada yang perlu digabung. */
  isOwn?: boolean;
}

export interface Applied {
  /** Record yang ditulis atau dihapus, beserta yang mungkin perlu dikirim ke server. */
  touched: RowKey[];
  events: DomainEvent[];
  /** Judul catatan yang kedua versinya disimpan. */
  copies: string[];
}

/** Pemilik lebih dulu, agar keputusan tentang isinya mengikuti pemiliknya. */
const APPLY_ORDER: readonly SyncStore[] = [
  "databases",
  "projects",
  "pages",
  "tasks",
  "databaseRecords",
  "databaseViews",
  "attachments",
  "revisions",
];

/** Record yang ikut terhapus bersama pemiliknya. */
const OWNERS: Partial<Record<SyncStore, { store: SyncStore; field: string }>> = {
  databaseRecords: { store: "databases", field: "databaseId" },
  databaseViews: { store: "databases", field: "databaseId" },
  revisions: { store: "pages", field: "pageId" },
};

const STORES = ["workspaces", "attachmentBlobs", ...SYNC_STORES] as const;

const idOf = ({ store, key }: RowKey): string => `${store}/${key}`;

/**
 * Menerapkan versi server ke data di perangkat ini. Datanya ditulis lebih dulu, baru
 * catatan sinkronisasinya: bila terputus di antaranya, perubahan yang sama diterima lagi
 * dan hasilnya sama.
 */
export async function applyChanges(
  db: Database,
  state: SyncStateStore,
  incoming: readonly IncomingChange[],
  onError: (error: unknown) => void,
  cursor?: number,
): Promise<Applied> {
  const changes = incoming
    .filter(({ store, key, row }) => {
      if (row === null) return true;
      const result = ROW_SCHEMAS[store].safeParse(row);
      if (!result.success) {
        const message = `Data ${store}/${key} dari server tidak valid`;
        onError(new ValidationError(message, { cause: result.error }));
      }
      return result.success;
    })
    .sort((a, b) => APPLY_ORDER.indexOf(a.store) - APPLY_ORDER.indexOf(b.store));
  const bases = new Map<string, Base | undefined>();
  const load = async (keys: readonly RowKey[]) => {
    const found = await state.bases(keys);
    keys.forEach((key, index) => bases.set(idOf(key), found[index]));
  };
  await load(changes);
  await load(
    changes.flatMap(({ store, row, key }) => {
      const owner = OWNERS[store];
      const id = (row ?? bases.get(idOf({ store, key }))?.row)?.[owner?.field ?? ""];
      return owner && typeof id === "string" ? [{ store: owner.store, key: id }] : [];
    }),
  );

  const session = new ApplySession(db, bases);
  if (changes.length > 0) {
    await runTransaction(db, STORES, "readwrite", (tx) =>
      session.run(tx as IdbTransaction<"readwrite">, changes),
    );
  }
  await state.save(session.settled, cursor);
  return session.result;
}

/** Penerapan satu kumpulan perubahan di dalam satu transaksi. */
class ApplySession {
  readonly settled: { store: SyncStore; key: ID; base: Base | undefined }[] = [];
  readonly result: Applied = { touched: [], events: [], copies: [] };
  readonly #bases: Map<string, Base | undefined>;
  readonly #tasks: IdbEntityRepository<"tasks">;
  readonly #pageRelations: IdbPageRelations;
  readonly #projectRelations: IdbProjectRelations;
  readonly #records: IdbRecordRepository;
  readonly #views: IdbViewRepository;

  constructor(db: Database, bases: Map<string, Base | undefined>) {
    this.#bases = bases;
    // Hanya menulis record yang sudah ada, tanpa membaca daftarnya.
    const options = { onInvalidRecord: () => undefined };
    const attachments = new IdbEntityRepository(db, "attachments", options);
    const pages = new IdbEntityRepository(db, "pages", options);
    this.#tasks = new IdbEntityRepository(db, "tasks", options);
    this.#pageRelations = new IdbPageRelations(db, pages, this.#tasks, attachments);
    this.#projectRelations = new IdbProjectRelations({
      tasks: this.#tasks,
      pages,
      attachments,
    });
    this.#records = new IdbRecordRepository(db, "databaseRecords", options);
    this.#views = new IdbViewRepository(db, "databaseViews", options);
  }

  async run(
    tx: IdbTransaction<"readwrite">,
    changes: readonly IncomingChange[],
  ): Promise<void> {
    const [workspace] = (await tx.objectStore("workspaces").getAll()) as { id: ID }[];
    for (const { store, key, seq, row, isOwn = false } of changes) {
      const base = this.#bases.get(idOf({ store, key }));
      if (base && seq <= base.seq) continue;
      const target = tx.objectStore(store);
      const local = (await target.get(key)) as Row | undefined;
      const remote = row && { ...row, workspaceId: workspace?.id };
      const outcome = isOwn
        ? ownOutcome(local, remote)
        : ((await this.#followOwner(tx, store, base, local, remote)) ??
          reconcile(store, base, local, remote));

      let current = local;
      if (outcome.kind === "delete") {
        if (local) await this.#delete(tx, store, key);
        current = undefined;
      } else if (outcome.kind === "put") {
        await target.put(outcome.row);
        this.#note(store, key, false);
        current = outcome.row;
        if (outcome.copy) {
          const { id } = outcome.copy as { id: ID };
          await target.put(outcome.copy);
          this.#note(store, id, false);
          this.result.copies.push(outcome.copy.title as string);
        }
      }
      this.result.touched.push({ store, key });

      const isGone = !remote && !current;
      const isSettled = outcome.kind !== "delete" && outcome.isSettled;
      const next: Base = {
        store,
        key,
        seq,
        stamp: isSettled && current ? stampOf(current) : "",
        row: remote,
      };
      this.#bases.set(idOf(next), isGone ? undefined : next);
      this.settled.push({ store, key, base: isGone ? undefined : next });
    }
  }

  /** Keputusan untuk record yang mengikuti pemiliknya, atau `undefined` bila tidak berlaku. */
  async #followOwner(
    tx: IdbTransaction<"readwrite">,
    store: SyncStore,
    base: Base | undefined,
    local: Row | undefined,
    remote: Row | null,
  ): Promise<Outcome | undefined> {
    const owner = OWNERS[store];
    if (!owner) return undefined;
    const ownerId = (remote ?? local ?? base?.row)?.[owner.field];
    if (typeof ownerId !== "string") return undefined;
    const ownerBase = this.#bases.get(idOf({ store: owner.store, key: ownerId }));
    const exists = (await tx.objectStore(owner.store).getKey(ownerId)) !== undefined;
    // Pemiliknya dihapus di sini, jadi isinya juga tetap terhapus.
    if (!exists && ownerBase?.row && remote) return { kind: "keep", isSettled: false };
    // Pemiliknya dihapus di perangkat lain, tetapi dipertahankan karena diubah di sini.
    if (exists && ownerBase?.row === null && !remote && local) {
      return { kind: "keep", isSettled: false };
    }
    return undefined;
  }

  /** Menghapus record dan melepas semua yang merujuknya, seperti saat dihapus di aplikasi. */
  async #delete(
    tx: IdbTransaction<"readwrite">,
    store: SyncStore,
    key: ID,
  ): Promise<void> {
    await tx.objectStore(store).delete(key);
    this.#note(store, key, true);
    await this.release(tx, { store, key });
  }

  async release(tx: IdbTransaction, { store, key }: RowKey): Promise<void> {
    const active = tx as unknown as Transaction;
    const note = (changed: SyncStore, ids: readonly ID[]) => {
      for (const id of ids) this.#note(changed, id, false);
    };
    switch (store) {
      case "pages":
        note("tasks", await this.#pageRelations.detachTasks(key, active));
        note("attachments", await this.#pageRelations.detachAttachments(key, active));
        await this.#pageRelations.deleteRevisions(key, active);
        note("pages", await this.#pageRelations.detachPages(key, active));
        return;
      case "projects":
        note("tasks", await this.#projectRelations.detachTasks(key, active));
        note("pages", await this.#projectRelations.detachPages(key, active));
        note("attachments", await this.#projectRelations.detachAttachments(key, active));
        return;
      case "tasks":
        note(
          "tasks",
          await this.#tasks.clearReference("byParent", "parentTaskId", key, active),
        );
        return;
      case "databases":
        await this.#records.deleteByDatabase(key, active);
        await this.#views.deleteByDatabase(key, active);
        return;
      case "attachments":
        await (tx as IdbTransaction<"readwrite">)
          .objectStore("attachmentBlobs")
          .delete(key);
    }
  }

  #note(store: SyncStore, key: ID, isDeleted: boolean): void {
    this.result.touched.push({ store, key });
    const event = eventOf(store, key, isDeleted);
    if (event) this.result.events.push(event);
  }
}

/** Versi di server berasal dari sini; perubahan sesudahnya tinggal dikirim. */
function ownOutcome(local: Row | undefined, remote: Row | null): Outcome {
  if (!local) return remote ? { kind: "keep", isSettled: false } : { kind: "delete" };
  return { kind: "keep", isSettled: remote !== null && hasSameContent(local, remote) };
}

/**
 * Melepas rujukan ke record yang dihapus di perangkat ini. Rujukan baru bisa datang dari
 * perangkat lain setelah penghapusannya.
 */
export async function releaseDeleted(
  db: Database,
  keys: readonly RowKey[],
): Promise<Applied> {
  const session = new ApplySession(db, new Map());
  const stores: StoreName[] = [...SYNC_STORES, "attachmentBlobs"];
  if (keys.length > 0) {
    await runTransaction(db, stores, "readwrite", async (tx) => {
      for (const key of keys) await session.release(tx, key);
    });
  }
  return session.result;
}
