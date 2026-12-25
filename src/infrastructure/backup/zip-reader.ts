import { ImportError } from "@/core/errors";
import { crc32 } from "./crc32";

const END_SIGNATURE = 0x06054b50;
const DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_BYTES = 22;
const DIRECTORY_BYTES = 46;
const LOCAL_BYTES = 30;
const MAX_COMMENT_BYTES = 0xffff;

const STORED = 0;
const DEFLATED = 8;
const ENCRYPTED_FLAG = 1;

export interface ZipEntry {
  name: string;
  /** Ukuran dan checksum isi menurut daftar isi ZIP; dibuktikan saat isinya dibaca. */
  size: number;
  checksum: number;
  method: typeof STORED | typeof DEFLATED;
  compressedSize: number;
  offset: number;
}

const damaged = (message: string, cause?: unknown): ImportError =>
  new ImportError("damaged", message, { cause });

/**
 * ZIP yang dibaca lewat daftar isinya. Hanya bagian yang diminta yang dimuat ke memori, dan
 * lampiran yang sendirinya berupa ZIP tidak dapat disangka sebagai bagian dari backup.
 */
export class ZipReader {
  readonly entries: ReadonlyMap<string, ZipEntry>;
  readonly #file: Blob;

  private constructor(file: Blob, entries: ReadonlyMap<string, ZipEntry>) {
    this.#file = file;
    this.entries = entries;
  }

  static async open(file: Blob): Promise<ZipReader> {
    const end = await findEnd(file);
    if (!end) {
      const start = await viewOf(file, 0, 4);
      const isZip =
        start.byteLength === 4 && start.getUint32(0, true) === LOCAL_SIGNATURE;
      // Unduhan yang terputus: awalnya benar, tetapi daftar isinya di akhir file tidak ada.
      if (isZip) throw damaged("ZIP terpotong");
      throw new ImportError("not-a-backup", "Bukan file ZIP");
    }
    const { count, size, offset } = end;
    if (offset + size > file.size) throw damaged("Daftar isi ZIP di luar batas file");
    const entries = parseDirectory(await viewOf(file, offset, size), count);
    const compressed = [...entries.values()].reduce(
      (sum, e) => sum + e.compressedSize,
      0,
    );
    // File yang saling tumpang tindih dipakai untuk membuat isi yang jauh lebih besar.
    if (compressed > file.size) throw damaged("Isi ZIP melebihi ukuran filenya");
    return new ZipReader(file, entries);
  }

  /** Seluruh isi file, setelah ukuran dan checksum-nya terbukti cocok. */
  async readText(entry: ZipEntry): Promise<string> {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    const decode = (chunk?: Uint8Array) => {
      try {
        text += decoder.decode(chunk, { stream: chunk !== undefined });
      } catch (error) {
        throw damaged(`${entry.name} bukan teks UTF-8`, error);
      }
    };
    await this.verify(entry, decode);
    decode();
    return text;
  }

  async readBlob(entry: ZipEntry, type: string): Promise<Blob> {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    await this.verify(entry, (chunk) => chunks.push(chunk));
    return new Blob(chunks, { type });
  }

  /** Membaca seluruh isi dan memastikan ukuran serta checksum-nya cocok. */
  async verify(
    entry: ZipEntry,
    onChunk: (chunk: Uint8Array<ArrayBuffer>) => void,
  ): Promise<void> {
    const reader = (await this.#open(entry)).getReader();
    let size = 0;
    let checksum = 0;
    try {
      for (;;) {
        const { done, value } = await readChunk(reader, entry);
        if (done) break;
        size += value.length;
        // Dihentikan di sini agar isi yang mengembang tidak menghabiskan memori.
        if (size > entry.size) throw damaged(`${entry.name} lebih besar dari catatannya`);
        checksum = crc32(value, checksum);
        onChunk(value);
      }
    } finally {
      reader.cancel().catch(() => undefined);
    }
    if (size !== entry.size || checksum !== entry.checksum) {
      throw damaged(`Isi ${entry.name} tidak cocok dengan checksum-nya`);
    }
  }

  async #open(entry: ZipEntry): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
    const { name, offset, compressedSize, method } = entry;
    const header = await viewOf(this.#file, offset, LOCAL_BYTES);
    if (
      header.byteLength < LOCAL_BYTES ||
      header.getUint32(0, true) !== LOCAL_SIGNATURE
    ) {
      throw damaged(`Awal ${name} tidak ditemukan`);
    }
    const start =
      offset + LOCAL_BYTES + header.getUint16(26, true) + header.getUint16(28, true);
    const data = this.#file.slice(start, start + compressedSize);
    if (data.size !== compressedSize) throw damaged(`${name} terpotong`);
    return method === STORED
      ? data.stream()
      : data.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  }
}

async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  { name }: ZipEntry,
): Promise<ReadableStreamReadResult<Uint8Array<ArrayBuffer>>> {
  try {
    return await reader.read();
  } catch (error) {
    throw damaged(`${name} gagal dibaca`, error);
  }
}

async function viewOf(file: Blob, offset: number, size: number): Promise<DataView> {
  return new DataView(await file.slice(offset, offset + size).arrayBuffer());
}

/** Penutup ZIP berada di akhir file, sebelum komentar yang panjangnya tidak tentu. */
async function findEnd(
  file: Blob,
): Promise<{ count: number; size: number; offset: number } | undefined> {
  const tailBytes = Math.min(file.size, END_BYTES + MAX_COMMENT_BYTES);
  const tail = await viewOf(file, file.size - tailBytes, tailBytes);
  for (let at = tail.byteLength - END_BYTES; at >= 0; at -= 1) {
    if (
      tail.getUint32(at, true) === END_SIGNATURE &&
      at + END_BYTES + tail.getUint16(at + 20, true) === tail.byteLength
    ) {
      return {
        count: tail.getUint16(at + 10, true),
        size: tail.getUint32(at + 12, true),
        offset: tail.getUint32(at + 16, true),
      };
    }
  }
  return undefined;
}

function parseDirectory(view: DataView, count: number): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder();
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    if (
      at + DIRECTORY_BYTES > view.byteLength ||
      view.getUint32(at, true) !== DIRECTORY_SIGNATURE
    ) {
      throw damaged("Daftar isi ZIP tidak terbaca");
    }
    const nameBytes = view.getUint16(at + 28, true);
    const nameAt = at + DIRECTORY_BYTES;
    if (nameAt + nameBytes > view.byteLength) throw damaged("Daftar isi ZIP terpotong");
    const name = decoder.decode(new Uint8Array(view.buffer, nameAt, nameBytes));
    const method = view.getUint16(at + 10, true);
    if (view.getUint16(at + 8, true) & ENCRYPTED_FLAG) {
      throw damaged(`${name} terenkripsi`);
    }
    if (method !== STORED && method !== DEFLATED) {
      throw damaged(`Kompresi ${name} tidak didukung`);
    }
    if (entries.has(name)) throw damaged(`${name} ada dua kali`);
    entries.set(name, {
      name,
      method,
      checksum: view.getUint32(at + 16, true),
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    });
    at =
      nameAt + nameBytes + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}
