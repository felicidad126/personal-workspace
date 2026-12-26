import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, type ReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ID } from "@/core/types";
import { idSchema } from "@/core/types";

/** Isi lampiran, satu file per ID. File yang sudah ada tidak pernah ditimpa. */
export class AttachmentFiles {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  async prepare(): Promise<void> {
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
  }

  /**
   * Menghapus sisa unggahan yang terputus karena server berhenti. Hanya untuk server yang
   * baru mulai: perintah lain bisa dijalankan selagi sebuah unggahan berlangsung.
   */
  async removeLeftovers(): Promise<void> {
    for (const name of await readdir(this.#folder)) {
      if (name.endsWith(".tmp")) await rm(join(this.#folder, name), { force: true });
    }
  }

  async list(): Promise<ID[]> {
    return (await readdir(this.#folder)).filter(
      (name) => idSchema.safeParse(name).success,
    );
  }

  /** `undefined` bila tidak ada. */
  async sizeOf(id: ID): Promise<number | undefined> {
    return (await stat(this.#pathOf(id)).catch(() => undefined))?.size;
  }

  read(id: ID): ReadStream {
    return createReadStream(this.#pathOf(id));
  }

  /** Lewat file sementara, sehingga unggahan yang terputus tidak pernah terlihat utuh. */
  async write(id: ID, content: Readable): Promise<void> {
    if ((await this.sizeOf(id)) !== undefined) {
      content.resume();
      return;
    }
    const temporary = join(this.#folder, `${randomUUID()}.tmp`);
    try {
      await pipeline(content, createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
      const file = await open(temporary, "r+");
      await file.sync().finally(() => file.close());
      await rename(temporary, this.#pathOf(id));
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  /** Menghapus file lama yang tidak ada di `kept`. */
  async prune(kept: ReadonlySet<ID>, writtenBefore: number): Promise<number> {
    let count = 0;
    for (const id of await this.list()) {
      if (kept.has(id)) continue;
      const { mtimeMs } = await stat(this.#pathOf(id));
      if (mtimeMs >= writtenBefore) continue;
      await rm(this.#pathOf(id), { force: true });
      count += 1;
    }
    return count;
  }

  /** `id` selalu sudah lolos `idSchema`, jadi tidak dapat menunjuk ke luar folder. */
  #pathOf(id: ID): string {
    return join(this.#folder, id);
  }
}
