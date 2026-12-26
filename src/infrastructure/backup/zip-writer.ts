import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { BackupTooLargeError } from "@/core/errors";
import { pause } from "./backup-rows";

/** Batas ZIP tanpa ekstensi ZIP64, yang tidak didukung `zip-reader.ts`. */
const MAX_ZIP_BYTES = 2 ** 32 - 1;
const MAX_ENTRIES = 2 ** 16 - 1;

/** Potongan sebesar ini dipindahkan ke `Blob`, yang dapat disimpan browser di luar memori. */
const SPILL_BYTES = 16_000_000;
const CHUNK_BYTES = 4_000_000;

export interface ZipFileWriter {
  /** Mengembalikan jumlah byte sebelum dikompresi. */
  write(text: string): number;
  end(): void;
}

/** Menyusun ZIP sedikit demi sedikit, satu file pada satu waktu. */
export class ZipWriter {
  readonly #zip: Zip;
  readonly #modifiedAt: number;
  readonly #onChunk: ((chunk: Uint8Array<ArrayBuffer>) => void) | undefined;
  readonly #spilled: Blob[] = [];
  #pending: Uint8Array<ArrayBuffer>[] = [];
  #pendingBytes = 0;
  #totalBytes = 0;
  #entries = 0;
  #error: Error | undefined;

  /** Dengan `onChunk`, isinya diserahkan langsung dan `finish` mengembalikan blob kosong. */
  constructor(modifiedAt: number, onChunk?: (chunk: Uint8Array<ArrayBuffer>) => void) {
    this.#modifiedAt = modifiedAt;
    this.#onChunk = onChunk;
    this.#zip = new Zip((error, chunk) => {
      if (error) this.#error ??= error;
      else this.#collect(chunk);
    });
  }

  /** File teks yang dikompresi. Harus diakhiri sebelum file lain ditambahkan. */
  addText(name: string): ZipFileWriter {
    const file = new ZipDeflate(name);
    this.#add(file);
    const encoder = new TextEncoder();
    return {
      write: (text) => {
        const bytes = encoder.encode(text);
        file.push(bytes);
        this.#throwIfFailed();
        return bytes.length;
      },
      end: () => {
        file.push(new Uint8Array(), true);
        this.#throwIfFailed();
      },
    };
  }

  /** Lampiran umumnya sudah terkompresi, jadi isinya disalin apa adanya. */
  async addBytes(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const file = new ZipPassThrough(name);
    this.#add(file);
    for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
      file.push(bytes.subarray(start, start + CHUNK_BYTES));
      this.#throwIfFailed();
      await pause();
    }
    file.push(new Uint8Array(), true);
    this.#throwIfFailed();
  }

  finish(): Blob {
    this.#zip.end();
    this.#throwIfFailed();
    this.#spill();
    return new Blob(this.#spilled, { type: "application/zip" });
  }

  #add(file: ZipDeflate | ZipPassThrough): void {
    this.#entries += 1;
    if (this.#entries > MAX_ENTRIES) {
      throw new BackupTooLargeError(`Lebih dari ${MAX_ENTRIES} file dalam satu ZIP`);
    }
    file.mtime = this.#modifiedAt;
    this.#zip.add(file);
    this.#throwIfFailed();
  }

  #collect(chunk: Uint8Array<ArrayBuffer>): void {
    this.#totalBytes += chunk.length;
    if (this.#totalBytes > MAX_ZIP_BYTES) {
      this.#error ??= new BackupTooLargeError(`ZIP melewati ${MAX_ZIP_BYTES} byte`);
      return;
    }
    if (this.#onChunk) {
      this.#onChunk(chunk);
      return;
    }
    this.#pending.push(chunk);
    this.#pendingBytes += chunk.length;
    if (this.#pendingBytes >= SPILL_BYTES) this.#spill();
  }

  #spill(): void {
    this.#spilled.push(new Blob(this.#pending));
    this.#pending = [];
    this.#pendingBytes = 0;
  }

  #throwIfFailed(): void {
    if (this.#error) throw this.#error;
  }
}
