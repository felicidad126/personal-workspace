import { z } from "@/core/validation";

/** Keterangan halaman yang disertakan Docmost di dalam ZIP-nya. */
export interface PageDetails {
  position?: string | undefined;
  createdAt?: number | undefined;
  updatedAt?: number | undefined;
}

export interface PlannedPage extends PageDetails {
  /** Letak filenya, atau `undefined` untuk halaman yang hanya menampung halaman lain. */
  path: string | undefined;
  /** Dipakai sebagai judul bila filenya tidak menyebutkan judul. */
  name: string;
  /** Halaman yang memuatnya. Selalu lebih awal di dalam rencana. */
  parent: PlannedPage | undefined;
}

export const METADATA_FILE = "docmost-metadata.json";

const DOCUMENT = /\.(?:md|markdown|html?)$/i;
/** Tempat Docmost menaruh lampiran, yang dapat berupa file Markdown juga. */
const ATTACHMENT = /(?:^|\/)files\/[^/]+\/[^/]+$/;
/** Berkas tambahan macOS dan Windows. */
const HIDDEN = /(?:^|\/)(?:__MACOSX\/|\.|Thumbs\.db$|desktop\.ini$)/;

export const isHidden = (path: string): boolean => HIDDEN.test(path);

const time = z.iso
  .datetime()
  .transform((value) => Date.parse(value))
  .optional()
  .catch(undefined);
const metadataSchema = z.object({
  pages: z.record(
    z.string(),
    z.object({
      position: z.string().optional().catch(undefined),
      createdAt: time,
      updatedAt: time,
    }),
  ),
});

/**
 * Keterangan setiap halaman menurut letak filenya. Kosong bila isinya tidak dikenal, karena
 * tanpa keterangan ini pun halamannya tetap dapat diimpor.
 */
export function parseMetadata(source: string, folder = ""): Map<string, PageDetails> {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return new Map();
  }
  const { data } = metadataSchema.safeParse(json);
  return new Map(
    Object.entries(data?.pages ?? {}).map(([path, details]) => [
      folder + decodePath(path),
      details,
    ]),
  );
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Menyusun halaman dari letak filenya: isi folder `Judul/` berada di dalam `Judul.md`.
 * Folder tanpa file seperti itu mendapat halaman sendiri, dan bila tidak ada satu halaman
 * yang memuat semuanya, semuanya dikumpulkan di halaman bernama `name`.
 */
export function planPages(
  paths: Iterable<string>,
  name: string,
  metadata: ReadonlyMap<string, PageDetails> = new Map(),
): PlannedPage[] {
  const visible = [...paths].filter((path) => !isHidden(path));
  const listed = visible.filter((path) => metadata.has(path));
  const documents =
    listed.length > 0
      ? listed
      : visible.filter((path) => DOCUMENT.test(path) && !ATTACHMENT.test(path));

  const pages = new Map<string, PlannedPage>();
  for (const path of documents) {
    const key = path.replace(DOCUMENT, "");
    const page = { path, name: nameOf(key), parent: undefined, ...metadata.get(path) };
    // Judul yang sama dengan jenis file berbeda tetap menjadi dua halaman.
    pages.set(pages.has(key) ? path : key, page);
  }

  const parentAt = (key: string): PlannedPage | undefined => {
    const folder = folderOf(key).slice(0, -1);
    if (!folder) return undefined;
    const existing = pages.get(folder);
    if (existing) return existing;
    const page: PlannedPage = {
      path: undefined,
      name: nameOf(folder),
      parent: parentAt(folder),
    };
    pages.set(folder, page);
    return page;
  };
  for (const [key, page] of [...pages]) page.parent = parentAt(key);

  const children = new Map<PlannedPage | undefined, PlannedPage[]>();
  for (const page of pages.values()) {
    const siblings = children.get(page.parent);
    if (siblings) siblings.push(page);
    else children.set(page.parent, [page]);
  }
  const inOrder = (parent: PlannedPage | undefined): PlannedPage[] =>
    (children.get(parent) ?? [])
      .sort(comparePages)
      .flatMap((page) => [page, ...inOrder(page)]);

  const planned = inOrder(undefined);
  const roots = children.get(undefined) ?? [];
  if (roots.length < 2) return planned;
  const collection: PlannedPage = { path: undefined, name, parent: undefined };
  for (const root of roots) root.parent = collection;
  return [collection, ...planned];
}

const collator = new Intl.Collator("id", { numeric: true });

/** Urutan di Docmost bila diketahui, selebihnya menurut nama. */
function comparePages(a: PlannedPage, b: PlannedPage): number {
  if (a.position && b.position && a.position !== b.position) {
    return a.position < b.position ? -1 : 1;
  }
  return collator.compare(a.name, b.name);
}

/** Alamat pengganti untuk isi ZIP; domain ini tidak mungkin ada. */
const ORIGIN = "https://zip.invalid";

/**
 * Letak file yang dituju `href` dari dalam file `from`, atau `undefined` bila tujuannya di
 * luar ZIP.
 */
export function resolvePath(from: string, href: string): string | undefined {
  const base = `${ORIGIN}/${from.split("/").map(encodeURIComponent).join("/")}`;
  const url = href.startsWith("#") ? null : URL.parse(href, base);
  if (url?.origin !== ORIGIN) return undefined;
  return decodePath(url.pathname.slice(1));
}
