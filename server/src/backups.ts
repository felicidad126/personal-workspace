import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ID } from "@/core/types";
import { DAY_MS } from "@/core/utilities";
import { ZipWriter } from "@/infrastructure/backup/zip-writer";
import { MIGRATIONS } from "@/infrastructure/database/migrations";
import {
  ATTACHMENT_FOLDER,
  BACKUP_FORMAT_VERSION,
  BACKUP_STORES,
  DATA_FILES,
  MANIFEST_FILE,
  type BackupManifest,
  type RecordCounts,
} from "@/modules/backup/model/backup-format";
import { isSyncStore } from "@/modules/sync/model/protocol";
import type { AttachmentFiles } from "./attachment-files";
import type { SyncDatabase } from "./sync-database";

const PREFIX = "personal-workspace-";
const DAILY = /^personal-workspace-\d{4}-\d{2}-\d{2}\.zip$/;
const SAFETY = /^personal-workspace-sebelum-hapus-.+\.zip$/;
const TEMPORARY = ".tmp";
const LEFTOVER = /\.tmp$/;
const KEPT_DAILY = 14;
const KEPT_SAFETY = 5;
/** Satu pemulihan datang dalam beberapa permintaan; yang disalin hanya keadaan sebelumnya. */
const SAFETY_INTERVAL_MS = 60 * 60 * 1000;

/** `seq` data saat backup otomatis terakhir dibuat. */
const LAST_SEQ_KEY = "lastBackupSeq";
const LAST_AT_KEY = "lastBackupAt";

interface BackupsDeps {
  folder: string;
  database: SyncDatabase;
  files: AttachmentFiles;
  appVersion: string;
  clock?: () => number;
}

/** Backup ZIP dengan format yang sama seperti buatan aplikasi, sehingga dapat dipulihkan di sana. */
export class Backups {
  readonly #deps: BackupsDeps;
  readonly #clock: () => number;
  #running: Promise<unknown> = Promise.resolve();
  #lastSafetyAt = 0;

  constructor(deps: BackupsDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? Date.now;
  }

  get lastAt(): number | undefined {
    const value = this.#deps.database.getMeta(LAST_AT_KEY);
    return value === undefined ? undefined : Number(value);
  }

  /** Membuat backup hari ini bila belum ada dan datanya berubah sejak yang terakhir. */
  createDaily(): Promise<boolean> {
    return this.#queue(async () => {
      const { database, folder } = this.#deps;
      const now = this.#clock();
      const { seq } = database;
      if (seq === 0 || String(seq) === database.getMeta(LAST_SEQ_KEY)) return false;
      const name = `${PREFIX}${localDate(now)}.zip`;
      if ((await this.#list(DAILY)).includes(name)) return false;
      await this.#removeLeftovers(now);
      await this.#write(join(folder, name));
      database.setMeta(LAST_SEQ_KEY, String(seq));
      database.setMeta(LAST_AT_KEY, String(now));
      await this.#keepNewest(DAILY, KEPT_DAILY);
      return true;
    });
  }

  /** Dibuat sebelum banyak data dihapus sekaligus, misalnya saat backup lama dipulihkan. */
  createSafetyCopy(): Promise<void> {
    return this.#queue(async () => {
      const now = this.#clock();
      if (now - this.#lastSafetyAt < SAFETY_INTERVAL_MS) return;
      const time = new Date(now).toISOString().replace(/[:.]/g, "-");
      await this.#write(join(this.#deps.folder, `${PREFIX}sebelum-hapus-${time}.zip`));
      this.#lastSafetyAt = now;
      await this.#keepNewest(SAFETY, KEPT_SAFETY);
    });
  }

  createAt(path: string): Promise<void> {
    return this.#queue(() => this.#write(path));
  }

  /** Membuat backup sementara, yang dihapus setelah `use` selesai. */
  async withCopy<T>(use: (path: string) => Promise<T>): Promise<T> {
    const path = join(this.#deps.folder, `${randomUUID()}${TEMPORARY}`);
    try {
      await this.createAt(path);
      return await use(path);
    } finally {
      await rm(path, { force: true });
    }
  }

  /** Dua backup bersamaan hanya memperlambat satu sama lain. */
  #queue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#running.then(work);
    this.#running = result.catch(() => undefined);
    return result;
  }

  async #list(pattern: RegExp): Promise<string[]> {
    await mkdir(this.#deps.folder, { recursive: true, mode: 0o700 });
    return (await readdir(this.#deps.folder)).filter((name) => pattern.test(name)).sort();
  }

  async #keepNewest(pattern: RegExp, count: number): Promise<void> {
    for (const name of (await this.#list(pattern)).slice(0, -count)) {
      await rm(join(this.#deps.folder, name), { force: true });
    }
  }

  /** File yang tertinggal karena servernya berhenti di tengah penulisan. */
  async #removeLeftovers(now: number): Promise<void> {
    for (const name of await this.#list(LEFTOVER)) {
      const path = join(this.#deps.folder, name);
      if (now - (await stat(path)).mtimeMs > DAY_MS) await rm(path, { force: true });
    }
  }

  async #write(path: string): Promise<void> {
    await mkdir(this.#deps.folder, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID().slice(0, 8)}${TEMPORARY}`;
    const output = await open(temporary, "wx", 0o600);
    try {
      let chunks: Uint8Array[] = [];
      const flush = async () => {
        const ready = Buffer.concat(chunks);
        chunks = [];
        await output.writeFile(ready);
      };
      const zip = new ZipWriter(this.#clock(), (chunk) => chunks.push(chunk));
      const { counts, attachments } = this.#addRecords(zip);
      await flush();

      const written: BackupManifest["attachments"] = [];
      for (const id of attachments) {
        const content = await this.#readAttachment(id);
        if (!content) continue;
        await zip.addBytes(ATTACHMENT_FOLDER + id, content);
        written.push({ id, size: content.length });
        await flush();
      }
      const manifest: BackupManifest = {
        appVersion: this.#deps.appVersion,
        createdAt: this.#clock(),
        backupFormatVersion: BACKUP_FORMAT_VERSION,
        schemaVersion: MIGRATIONS.length,
        counts,
        attachments: written,
      };
      const file = zip.addText(MANIFEST_FILE);
      file.write(JSON.stringify(manifest, null, 2));
      file.end();
      zip.finish();
      await flush();
      await output.sync();
      await output.close();
      await rename(temporary, path);
    } catch (error) {
      await output.close().catch(() => undefined);
      await rm(temporary, { force: true });
      throw error;
    }
  }

  /** Tanpa jeda di dalamnya, sehingga isinya keadaan pada satu saat. */
  #addRecords(zip: ZipWriter) {
    const { database } = this.#deps;
    const counts = {} as RecordCounts;
    const attachments: ID[] = [];
    for (const store of BACKUP_STORES) {
      const rows =
        store === "workspaces"
          ? [JSON.stringify(database.workspace)]
          : isSyncStore(store)
            ? database.rowsOf(store)
            : [];
      const file = zip.addText(DATA_FILES[store]);
      let count = 0;
      file.write("[");
      for (const row of rows) {
        file.write(count === 0 ? row : `,\n${row}`);
        count += 1;
        if (store === "attachments") attachments.push((JSON.parse(row) as { id: ID }).id);
      }
      file.write("]\n");
      file.end();
      counts[store] = count;
    }
    return { counts, attachments };
  }

  async #readAttachment(id: ID): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const { files } = this.#deps;
    if ((await files.sizeOf(id)) === undefined) return undefined;
    const parts: Buffer[] = [];
    for await (const part of files.read(id)) parts.push(part as Buffer);
    return new Uint8Array(Buffer.concat(parts));
  }
}

/** Tanggal menurut jam komputer ini, misalnya `2026-12-31`. */
function localDate(time: number): string {
  const date = new Date(time);
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, "0")).join("-");
}
