import "fake-indexeddb/auto";
import { createHash, randomUUID } from "node:crypto";
import { createEventBus, type DomainEvent } from "@/core/events";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import { openDatabase, type Database } from "@/infrastructure/database/db";
import {
  createEngine,
  type Engine,
  type EngineReply,
  type EngineRequest,
} from "../engine/engine";
import { CliError } from "../errors";
import { exists, readFileOrFail, writeFileSafely } from "../files";
import type { History } from "../history";
import { provideDom } from "./dom";
import type { Target } from "./target";

const digestOf = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Nama yang belum dipakai: `x.asli.zip`, lalu `x.asli-2.zip`, dan seterusnya. */
async function originalPathFor(path: string): Promise<string> {
  const base = path.replace(/\.zip$/i, "");
  for (let count = 1; ; count += 1) {
    const candidate = `${base}.asli${count === 1 ? "" : `-${count}`}.zip`;
    if (!(await exists(candidate))) return candidate;
  }
}

/**
 * Mengelola satu file backup. Isinya dipulihkan ke IndexedDB di memori, diolah oleh service
 * aplikasi, lalu ditulis lagi sebagai backup yang utuh.
 */
export class FileTarget implements Target {
  readonly key: string;
  readonly #path: string;
  readonly #notify: (message: string) => void;
  #loaded: { digest: string; db: Database; engine: Engine } | undefined;

  constructor(path: string, notify: (message: string) => void) {
    this.#path = path;
    this.#notify = notify;
    this.key = `file:${path}`;
  }

  /** Membuat file berisi workspace kosong. */
  static async create(path: string): Promise<string> {
    const { db, engine } = await openEmpty();
    try {
      const bytes = await bytesOf(engine);
      await writeFileSafely(path, bytes);
      return digestOf(bytes);
    } finally {
      db.close();
    }
  }

  async execute(request: EngineRequest, history: History): Promise<EngineReply> {
    const original = await readFileOrFail(this.#path);
    const loaded = await this.#load(original);
    if (request.type === "revert" && loaded.digest !== history.digest) {
      throw new CliError(
        "conflict",
        `${this.#path} sudah diganti di luar CLI, jadi riwayatnya tidak berlaku lagi.`,
      );
    }
    const reply = await loaded.engine.execute(request);
    if (!reply.ok || reply.changes.length === 0) return reply;

    try {
      await this.#save(loaded, original, history);
    } catch (error) {
      // Isi di memori sudah berbeda dari file, jadi perintah berikutnya harus membaca ulang.
      await this.close();
      throw error;
    }
    return reply;
  }

  createBackup(): Promise<Uint8Array> {
    return readFileOrFail(this.#path);
  }

  close(): Promise<void> {
    this.#loaded?.db.close();
    this.#loaded = undefined;
    return Promise.resolve();
  }

  async #load(original: Buffer<ArrayBuffer>) {
    const digest = digestOf(original);
    if (this.#loaded?.digest === digest) return this.#loaded;
    await this.close();
    const { db, engine } = await openEmpty(new Blob([original]));
    return (this.#loaded = { digest, db, engine });
  }

  async #save(
    loaded: { digest: string; engine: Engine },
    original: Uint8Array,
    history: History,
  ): Promise<void> {
    const bytes = await bytesOf(loaded.engine);
    if (digestOf(await readFileOrFail(this.#path)) !== loaded.digest) {
      throw new CliError(
        "conflict",
        `${this.#path} diubah program lain saat perintah berjalan. Jalankan sekali lagi.`,
      );
    }
    // Bukan tulisan CLI: bisa jadi ini satu-satunya backup pengguna.
    if (loaded.digest !== history.digest) {
      const copy = await originalPathFor(this.#path);
      await writeFileSafely(copy, original);
      history.clear();
      this.#notify(`Isi asli disimpan di ${copy}.`);
    }
    await writeFileSafely(this.#path, bytes);
    loaded.digest = digestOf(bytes);
    history.setDigest(loaded.digest);
  }
}

async function openEmpty(content?: Blob): Promise<{ db: Database; engine: Engine }> {
  provideDom();
  const db = await openDatabase({ name: randomUUID() });
  try {
    if (content) {
      const storage = new IdbBackupStorage(db);
      const backup = await storage.open(content, () => undefined);
      const metadata = { lastBackupAt: backup.manifest.createdAt };
      await storage.restore(backup, metadata, () => undefined);
    }
    const events = createEventBus<DomainEvent>(console.error);
    return { db, engine: await createEngine(db, events) };
  } catch (error) {
    db.close();
    throw error;
  }
}

async function bytesOf(engine: Engine): Promise<Uint8Array> {
  const { file } = await engine.createBackup();
  return new Uint8Array(await file.arrayBuffer());
}
