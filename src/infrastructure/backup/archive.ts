import { ImportError, InputError } from "@/core/errors";
import type { Archive } from "@/modules/notes/model/archive";
import { ZipReader, type ZipEntry } from "./zip-reader";

/** Membuka ZIP dari program lain, misalnya hasil ekspor Docmost. */
export async function openArchive(file: Blob): Promise<Archive> {
  const zip = await readable(ZipReader.open(file));
  const entryAt = (path: string): ZipEntry => {
    const entry = zip.entries.get(path);
    if (!entry) throw new RangeError(`${path} tidak ada di dalam ZIP`);
    return entry;
  };
  return {
    files: new Map([...zip.entries].filter(([path]) => !path.endsWith("/"))),
    readText: (path) => readable(zip.readText(entryAt(path))),
    readBlob: (path) => readable(zip.readBlob(entryAt(path), "")),
  };
}

/** Pesan `ImportError` berbicara tentang backup, jadi diganti untuk ZIP biasa. */
async function readable<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    throw new InputError(
      error.reason === "not-a-backup"
        ? "File ini bukan ZIP yang dapat dibaca."
        : "ZIP ini rusak, tidak lengkap, atau terkunci kata sandi. Ekspor sekali lagi, lalu impor file yang baru.",
      { cause: error },
    );
  }
}
