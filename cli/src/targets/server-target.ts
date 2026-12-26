import { randomUUID } from "node:crypto";
import type { ID } from "@/core/types";
import type { SyncApi } from "@/infrastructure/sync/sync-api";
import {
  isSyncStore,
  type PullReply,
  type PushChange,
  type PushResult,
  type RemoteChange,
} from "@/modules/sync/model/protocol";
import type { EngineReply, EngineRequest } from "../engine/engine";
import type { RowChange } from "../engine/write-recorder";
import { CliError } from "../errors";
import { openInMemory, type MemoryEngine } from "./memory-engine";
import type { Target } from "./target";

/** Bentrok hanya terjadi bila perangkat lain menyimpan data yang sama saat itu juga. */
const MAX_ATTEMPTS = 3;

interface Loaded extends MemoryEngine {
  serverId: string;
  /** Yang dikirim dengan ID ini tidak dikirim balik oleh server. */
  device: ID;
  cursor: number;
  /** `seq` setiap record, sebagai dasar perubahannya. */
  versions: Map<string, number>;
}

const idOf = ({ store, key }: { store: string; key: string }): string =>
  `${store}/${key}`;

/**
 * Mengelola data di `server/`. Datanya disalin ke memori, diolah oleh service aplikasi, lalu
 * perubahannya dikirim sekaligus: tersimpan semua, atau tidak sama sekali.
 */
export class ServerTarget implements Target {
  readonly key: string;
  readonly #api: SyncApi;
  #loaded: Loaded | undefined;

  constructor(url: string, api: SyncApi) {
    this.key = `server:${url}`;
    this.#api = api;
  }

  async execute(request: EngineRequest): Promise<EngineReply> {
    if (request.type === "run" && request.command.startsWith("settings ")) {
      throw new CliError(
        "usage",
        "Pengaturan berlaku per perangkat, jadi tidak ada di server. Ubah lewat aplikasinya.",
      );
    }
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const loaded = await this.#refresh();
      const reply = await loaded.engine.execute(request);
      if (!reply.ok || reply.changes.length === 0) return reply;
      if (await this.#push(loaded, reply.changes)) return reply;
    }
    throw new CliError(
      "conflict",
      "Data ini terus diubah perangkat lain. Jalankan perintahnya sekali lagi.",
    );
  }

  async createBackup(): Promise<Uint8Array> {
    return new Uint8Array(await (await this.#api.downloadBackup()).arrayBuffer());
  }

  close(): Promise<void> {
    this.#loaded?.db.close();
    this.#loaded = undefined;
    return Promise.resolve();
  }

  /** Mengambil semua yang berubah sejak perintah sebelumnya. */
  async #refresh(): Promise<Loaded> {
    let reply = await this.#pull();
    if (this.#loaded && this.#loaded.serverId !== reply.serverId) {
      await this.close();
      reply = await this.#pull();
    }
    const loaded = (this.#loaded ??= await openEmpty(reply.serverId));
    for (;;) {
      await store(loaded, reply.changes);
      loaded.cursor = reply.seq;
      if (!reply.hasMore) break;
      reply = await this.#pull();
    }
    await this.#markFiles(loaded);
    return loaded;
  }

  #pull(): Promise<PullReply> {
    const { cursor = 0, device = randomUUID() } = this.#loaded ?? {};
    return this.#api.pull(cursor, device);
  }

  /** Isi lampiran tidak diunduh, tetapi pemeriksaan data harus tahu mana yang ada. */
  async #markFiles({ db }: Loaded): Promise<void> {
    const [files, known, marked] = await Promise.all([
      this.#api.listFiles(),
      db.getAllKeys("attachments"),
      db.getAllKeys("attachmentBlobs"),
    ]);
    const missing = new Set(known.filter((id) => files.has(id)));
    for (const id of marked) missing.delete(id);
    const tx = db.transaction("attachmentBlobs", "readwrite");
    for (const id of missing) void tx.store.put({ id, blob: new Blob() });
    await tx.done;
  }

  /** Mengembalikan `false` bila perintahnya harus diulang dengan data yang terbaru. */
  async #push(loaded: Loaded, changes: readonly RowChange[]): Promise<boolean> {
    const { device, versions } = loaded;
    const rows = changes.flatMap(({ store: name, key, after }): PushChange[] =>
      isSyncStore(name)
        ? [
            {
              store: name,
              key,
              base: versions.get(`${name}/${key}`) ?? 0,
              row: after ?? null,
            },
          ]
        : [],
    );
    try {
      let { results } = await this.#api.push({ changes: rows, isAtomic: true }, device);
      const revived = rows.map((row, index) => withTombstone(row, results[index]));
      if (revived.some((row, index) => row !== rows[index])) {
        ({ results } = await this.#api.push(
          { changes: revived, isAtomic: true },
          device,
        ));
      }
      if (results.every(({ status }) => status === "saved")) {
        results.forEach((result, index) => {
          const row = rows[index];
          if (row && result.status === "saved") versions.set(idOf(row), result.seq);
        });
        return true;
      }
      const invalid = results.find(({ status }) => status === "invalid");
      if (invalid?.status === "invalid") {
        throw new CliError("server", `Server menolak perubahan ini: ${invalid.message}`);
      }
    } catch (error) {
      // Isi di memori sudah berbeda dari server, jadi perintah berikutnya membaca ulang.
      await this.close();
      throw error;
    }
    await this.close();
    return false;
  }
}

/** Data yang pernah dihapus dibuat lagi, misalnya oleh “undo”; server masih mencatatnya. */
function withTombstone(change: PushChange, result: PushResult | undefined): PushChange {
  return result?.status === "conflict" && result.row === null && change.base === 0
    ? { ...change, base: result.seq }
    : change;
}

async function openEmpty(serverId: string): Promise<Loaded> {
  const memory = await openInMemory(async (db) => {
    // Selalu sama untuk server yang sama, agar “undo” mengenali data yang belum berubah.
    const workspace = {
      id: serverId,
      name: "Personal Workspace",
      createdAt: 0,
      updatedAt: 0,
    };
    await db.put("workspaces", workspace);
  });
  return { ...memory, serverId, device: randomUUID(), cursor: 0, versions: new Map() };
}

async function store(
  { db, serverId, versions }: Loaded,
  changes: readonly RemoteChange[],
): Promise<void> {
  if (changes.length === 0) return;
  const stores = [...new Set(changes.map((change) => change.store))];
  const tx = db.transaction(stores, "readwrite");
  for (const { store: name, key, seq, row } of changes) {
    const target = tx.objectStore(name);
    void (row
      ? target.put({ ...row, workspaceId: serverId } as never)
      : target.delete(key));
    versions.set(`${name}/${key}`, seq);
  }
  await tx.done;
}
