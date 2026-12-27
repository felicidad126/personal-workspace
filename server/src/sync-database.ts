import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { ID } from "@/core/types";
import { ROW_SCHEMAS } from "@/infrastructure/backup/backup-rows";
import { isAcceptedFile } from "@/modules/attachments/model/file-type";
import type {
  PullReply,
  PushChange,
  PushRequest,
  PushResult,
  SyncStore,
} from "@/modules/sync/model/protocol";

/**
 * - 2: record dapat memuat halaman bertingkat dan blok baru. Susunan tabelnya tetap, tetapi
 *   server versi lama harus menolaknya agar isinya tidak disunting aplikasi versi lama.
 */
const SCHEMA_VERSION = 2;

const SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE rows (
    store TEXT NOT NULL,
    key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    -- NULL berarti sudah dihapus; barisnya tetap ada agar semua perangkat mengetahuinya.
    row TEXT,
    device TEXT NOT NULL,
    changedAt INTEGER NOT NULL,
    PRIMARY KEY (store, key)
  ) STRICT, WITHOUT ROWID;
  CREATE UNIQUE INDEX rowsBySeq ON rows (seq);
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY,
    createdAt INTEGER NOT NULL,
    usedAt INTEGER NOT NULL
  ) STRICT;
`;

/** Batas satu jawaban, agar ponsel tidak harus menampung semuanya sekaligus. */
const MAX_PULL_ROWS = 1000;
const MAX_PULL_CHARS = 4_000_000;

const SESSION_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
/** Jarak pencatatan pemakaian sesi, agar tidak setiap permintaan menulis ke disk. */
const SESSION_TOUCH_MS = 60 * 60 * 1000;

interface StoredRow {
  store: SyncStore;
  key: ID;
  seq: number;
  row: string | null;
  device: string;
}

const hashOf = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** Semua data di server kecuali isi lampiran, dalam satu file SQLite. */
export class SyncDatabase {
  readonly #db: DatabaseSync;
  readonly #path: string;
  readonly #clock: () => number;
  readonly serverId: string;
  /** Mengisi `workspaceId`, karena setiap perangkat membuat ID-nya sendiri. */
  readonly workspace: { id: ID; name: string; createdAt: number; updatedAt: number };

  constructor(path: string, clock: () => number = Date.now) {
    this.#clock = clock;
    this.#path = path;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
    `);
    this.#migrate();
    this.serverId = this.#ensureMeta("serverId", randomUUID);
    const createdAt = Number(this.#ensureMeta("createdAt", () => String(clock())));
    this.workspace = {
      id: this.#ensureMeta("workspaceId", randomUUID),
      name: "Personal Workspace",
      createdAt,
      updatedAt: createdAt,
    };
  }

  get seq(): number {
    const row = this.#db.prepare("SELECT max(seq) AS seq FROM rows").get();
    return Number(row?.seq ?? 0);
  }

  /**
   * Perubahan setelah `since` yang bukan berasal dari `device`, termasuk penghapusan.
   * `since` 0 belum tentu perangkat baru: ia bisa bergabung saat server ini masih kosong,
   * lalu mengirim data yang kemudian dihapus perangkat lain.
   */
  pull(since: number, device: string): PullReply {
    const rows = this.#db
      .prepare(
        "SELECT store, key, seq, row FROM rows WHERE seq > ? AND device <> ? ORDER BY seq",
      )
      .iterate(since, device) as Iterable<StoredRow>;
    const latest = this.seq;
    const changes: PullReply["changes"] = [];
    let length = 0;
    for (const { store, key, seq, row } of rows) {
      if (changes.length >= MAX_PULL_ROWS || length >= MAX_PULL_CHARS) {
        const last = changes.at(-1)?.seq ?? since;
        return { serverId: this.serverId, seq: last, changes, hasMore: true };
      }
      changes.push({ store, key, seq, row: parseRow(row) });
      length += row?.length ?? 0;
    }
    return { serverId: this.serverId, seq: latest, changes, hasMore: false };
  }

  /** Menyimpan setiap perubahan yang `base`-nya masih versi terakhir. */
  push({ changes, isAtomic = false }: PushRequest, device: string): PushResult[] {
    return this.#transaction((rollBack) => {
      const results = changes.map((change) => this.#save(change, device));
      if (isAtomic && results.some(({ status }) => status !== "saved")) rollBack();
      return results;
    });
  }

  /** Semua record yang ada di satu store, sebagai teks JSON. */
  *rowsOf(store: SyncStore): Generator<string> {
    const rows = this.#db
      .prepare("SELECT row FROM rows WHERE store = ? AND row IS NOT NULL ORDER BY key")
      .iterate(store) as Iterable<{ row: string }>;
    for (const { row } of rows) yield row;
  }

  /** Lampiran yang masih dipakai, atau baru dihapus setelah `deletedAfter`. */
  listKeptAttachments(deletedAfter: number): Set<ID> {
    const rows = this.#db
      .prepare(
        "SELECT key FROM rows WHERE store = 'attachments' AND (row IS NOT NULL OR changedAt > ?)",
      )
      .all(deletedAfter) as unknown as { key: ID }[];
    return new Set(rows.map(({ key }) => key));
  }

  getMeta(key: string): string | undefined {
    const row = this.#db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row?.value as string | undefined;
  }

  setMeta(key: string, value: string): void {
    this.#db
      .prepare(
        "INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  /** Yang disimpan hanya hash-nya, jadi salinan database tidak dapat dipakai untuk masuk. */
  addSession(token: string): void {
    const now = this.#clock();
    this.#db.prepare("DELETE FROM sessions WHERE usedAt < ?").run(now - SESSION_IDLE_MS);
    this.#db
      .prepare("INSERT INTO sessions VALUES (?, ?, ?)")
      .run(hashOf(token), now, now);
  }

  hasSession(token: string): boolean {
    const hash = hashOf(token);
    const session = this.#db
      .prepare("SELECT usedAt FROM sessions WHERE hash = ?")
      .get(hash);
    if (!session) return false;
    const now = this.#clock();
    const idle = now - Number(session.usedAt);
    if (idle > SESSION_IDLE_MS) return false;
    if (idle > SESSION_TOUCH_MS) {
      this.#db.prepare("UPDATE sessions SET usedAt = ? WHERE hash = ?").run(now, hash);
    }
    return true;
  }

  deleteSession(token: string): void {
    this.#db.prepare("DELETE FROM sessions WHERE hash = ?").run(hashOf(token));
  }

  deleteAllSessions(): void {
    this.#db.exec("DELETE FROM sessions");
  }

  close(): void {
    this.#db.close();
  }

  #save({ store, key, base, row }: PushChange, device: string): PushResult {
    const current = this.#db
      .prepare("SELECT seq, row, device FROM rows WHERE store = ? AND key = ?")
      .get(store, key) as unknown as StoredRow | undefined;
    if ((current?.seq ?? 0) !== base) {
      return {
        status: "conflict",
        seq: current?.seq ?? 0,
        row: parseRow(current?.row ?? null),
        isOwn: current?.device === device,
      };
    }
    const next = row && { ...row, workspaceId: this.workspace.id };
    const problem = next && problemOf(store, key, next);
    if (problem) return { status: "invalid", message: problem };

    const seq = this.seq + 1;
    this.#db
      .prepare(
        `INSERT INTO rows VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET seq = excluded.seq, row = excluded.row,
           device = excluded.device, changedAt = excluded.changedAt`,
      )
      .run(store, key, seq, next && JSON.stringify(next), device, this.#clock());
    return { status: "saved", seq };
  }

  #transaction<T>(work: (rollBack: () => void) => T): T {
    let ending = "COMMIT";
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work(() => {
        ending = "ROLLBACK";
      });
      this.#db.exec(ending);
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  #migrate(): void {
    const version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version);
    if (version > SCHEMA_VERSION) {
      throw new Error(
        "Data ini dibuat oleh server versi yang lebih baru. Perbarui programnya.",
      );
    }
    if (version === SCHEMA_VERSION) return;
    if (version > 0) this.#keepCopy(version);
    this.#transaction(() => {
      if (version === 0) this.#db.exec(SCHEMA);
      this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  /** Salinan yang masih dapat dibuka program versi lama, misalnya `workspace.v1.sqlite`. */
  #keepCopy(version: number): void {
    const copy = this.#path.replace(/(\.[^./\\]+)?$/, `.v${version}$1`);
    if (existsSync(copy)) return;
    // Salinan yang terputus di tengah jalan tidak boleh dikira sudah lengkap.
    const partial = `${copy}.tmp`;
    rmSync(partial, { force: true });
    this.#db.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`);
    renameSync(partial, copy);
  }

  #ensureMeta(key: string, create: () => string): string {
    const existing = this.getMeta(key);
    if (existing !== undefined) return existing;
    const value = create();
    this.setMeta(key, value);
    return value;
  }
}

const parseRow = (text: string | null): Record<string, unknown> | null =>
  text === null ? null : (JSON.parse(text) as Record<string, unknown>);

/** Alasan `row` tidak boleh disimpan. Isinya diperiksa seperti saat memulihkan backup. */
function problemOf(
  store: SyncStore,
  key: ID,
  row: Record<string, unknown>,
): string | undefined {
  const result = ROW_SCHEMAS[store].safeParse(row);
  if (!result.success) {
    const [issue] = result.error.issues;
    return `${store}/${key}: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`;
  }
  if (row.id !== key) return `${store}/${key}: ID tidak cocok`;
  if (
    store === "attachments" &&
    !isAcceptedFile(row as { name: string; mimeType: string })
  ) {
    return `${store}/${key}: jenis file tidak didukung`;
  }
  return undefined;
}
