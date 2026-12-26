/** Isi sebuah file ZIP, menurut letaknya di dalam ZIP itu. */
export interface Archive {
  readonly files: ReadonlyMap<string, { size: number }>;
  /** Gagal bila isinya rusak atau bukan teks UTF-8. */
  readText(path: string): Promise<string>;
  readBlob(path: string): Promise<Blob>;
}

/** Gagal dengan `InputError` bila `file` bukan ZIP yang dapat dibaca. */
export type OpenArchive = (file: Blob) => Promise<Archive>;
