import { ImportError, InputError } from "@/core/errors";
import type { Archive } from "@/modules/notes/model/archive";
import { ZipReader, type ZipEntry } from "./zip-reader";

/** Membuka ZIP dari program lain, misalnya hasil ekspor Docmost. */
export async function openArchive(file: Blob): Promise<Archive> {
  const zip = await readable(ZipReader.open(file));
  const files = new Map<string, ZipEntry>();
  for (const [path, entry] of zip.entries) {
    if (!path.endsWith("/")) files.set(tidyPath(path), entry);
  }
  const entryAt = (path: string): ZipEntry => {
    const entry = files.get(path);
    if (!entry) throw new RangeError(`${path} tidak ada di dalam ZIP`);
    return entry;
  };
  return {
    files,
    readText: (path) => readable(zip.readText(entryAt(path))),
    readBlob: (path) => readable(zip.readBlob(entryAt(path), "")),
  };
}

/** Docmost menulis lampirannya sebagai `/files/…` dan `Halaman//files/…`. */
const tidyPath = (path: string): string => path.split("/").filter(Boolean).join("/");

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
