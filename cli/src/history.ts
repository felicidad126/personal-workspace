import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "@/core/validation";
import { BACKUP_STORES, type BackupStore } from "@/modules/backup/model/backup-format";
import type { RowChange } from "./engine/write-recorder";
import { HOME, readState, writeState } from "./state";

const MAX_ENTRIES = 50;
const FOLDER = "history";

const rowSchema = z.record(z.string(), z.unknown());

const entrySchema = z.object({
  command: z.string(),
  at: z.number(),
  changes: z.array(
    z.object({
      store: z.enum(BACKUP_STORES as [BackupStore, ...BackupStore[]]),
      key: z.string(),
      before: rowSchema.exactOptional(),
      after: rowSchema.exactOptional(),
    }),
  ),
});
export type HistoryEntry = z.infer<typeof entrySchema>;

const historySchema = z.object({
  /** Tempat datanya, hanya untuk dibaca manusia. */
  target: z.string(),
  undo: z.array(entrySchema),
  redo: z.array(entrySchema),
  /** Sidik file yang terakhir ditulis CLI; lihat `FileTarget`. */
  digest: z.string().exactOptional(),
});
type HistoryData = z.infer<typeof historySchema>;

/** Riwayat perubahan satu workspace, tersimpan di antara pemanggilan CLI. */
export class History {
  readonly #file: string;
  #data: HistoryData;

  private constructor(file: string, data: HistoryData) {
    this.#file = file;
    this.#data = data;
  }

  static async open(target: string): Promise<History> {
    const name = createHash("sha256").update(target).digest("hex").slice(0, 32);
    const file = join(FOLDER, `${name}.json`);
    const data = await readState(file, historySchema);
    return new History(file, data ?? { target, undo: [], redo: [] });
  }

  get undoable(): readonly HistoryEntry[] {
    return this.#data.undo;
  }

  get redoable(): readonly HistoryEntry[] {
    return this.#data.redo;
  }

  get digest(): string | undefined {
    return this.#data.digest;
  }

  /** Mencatat file yang baru ditulis CLI. Belum tersimpan sebelum `save` atau `record`. */
  setDigest(digest: string): void {
    this.#data = { ...this.#data, digest };
  }

  /** Riwayat file yang isinya diganti pihak lain tidak berlaku lagi. */
  clear(): void {
    this.#data = { ...this.#data, undo: [], redo: [] };
  }

  async record(command: string, changes: RowChange[]): Promise<void> {
    const entry = { command, at: Date.now(), changes };
    const undo = [...this.#data.undo, entry].slice(-MAX_ENTRIES);
    this.#data = { ...this.#data, undo, redo: [] };
    await this.save();
  }

  /** Memindahkan perintah terakhir dari satu tumpukan ke tumpukan lawannya. */
  async move(from: "undo" | "redo", changes: RowChange[]): Promise<void> {
    const entry = this.#data[from].at(-1);
    if (!entry) return;
    const to = from === "undo" ? "redo" : "undo";
    this.#data = {
      ...this.#data,
      [from]: this.#data[from].slice(0, -1),
      [to]: [...this.#data[to], { ...entry, changes }],
    };
    await this.save();
  }

  async save(): Promise<void> {
    await mkdir(join(HOME, FOLDER), { recursive: true, mode: 0o700 });
    await writeState(this.#file, this.#data);
  }
}
