import { FileRejectedError, InputError } from "@/core/errors";
import type { ID } from "@/core/types";
import { newId, systemClock } from "@/core/utilities";
import { inspectFile, isImage, type AttachmentService } from "@/modules/attachments";
import type { Archive } from "../model/archive";
import {
  isHidden,
  METADATA_FILE,
  parseMetadata,
  planPages,
  resolvePath,
  type PlannedPage,
} from "../model/import-plan";
import { EMPTY_DOCUMENT, type RichTextNode } from "../model/rich-text";
import { importHtml, importMarkdown } from "./document-converter";
import type { ImportReferences } from "./import-references";
import type { NoteService } from "./note-service";

const MAX_DOCUMENT_BYTES = 5_000_000;

export type SkipReason =
  | FileRejectedError["reason"]
  /** Disebut di sebuah halaman, tetapi tidak ada di dalam ZIP. */
  | "missing"
  /** Ada di dalam ZIP, tetapi tidak dirujuk halaman mana pun. */
  | "unused";

export interface ImportResult {
  /** Halaman teratas, yang memuat semua halaman lain. */
  rootId: ID;
  pages: number;
  attachments: number;
  skipped: { name: string; reason: SkipReason }[];
}

export interface ArchiveImportDeps {
  notes: NoteService;
  attachments: AttachmentService;
  /** `done` dari 0 sampai 1. */
  onProgress?: (done: number) => void;
}

interface Found {
  id: ID;
  name: string;
  isImage: boolean;
  pageId: ID;
}

/**
 * Mengimpor ZIP berisi Markdown atau HTML beserta susunan halaman, lampiran, dan tautannya.
 * Halaman ditulis paling akhir dan sekaligus: bila ada yang gagal, tidak ada halaman yang
 * tersimpan setengahnya, dan lampiran yang telanjur tersimpan dibersihkan garbage collection.
 */
export async function importArchive(
  archive: Archive,
  name: string,
  { notes, attachments, onProgress }: ArchiveImportDeps,
): Promise<ImportResult> {
  const planned = planPages(archive.files.keys(), name, await readMetadata(archive));
  const [root] = planned;
  if (!root) throw new InputError("ZIP ini tidak berisi file Markdown atau HTML.");

  const files = new FileCollector(archive);
  const pages = new Map(planned.map((page) => [page, { page, id: newId() }]));
  const byPath = new Map([...pages.values()].map((entry) => [entry.page.path, entry]));
  const total = planned.length;
  const now = systemClock();
  const converted = [];
  for (const { page, id } of pages.values()) {
    const document = await convert(archive, page, {
      page: (href) => {
        const target = page.path && resolvePath(page.path, href);
        const found = target ? byPath.get(target) : undefined;
        return found && { id: found.id, name: found.page.name };
      },
      attachment: (href) => files.find(page.path ?? "", href, id),
    });
    const parentId = page.parent && pages.get(page.parent)?.id;
    converted.push({
      ...document,
      id,
      ...(parentId && { parentId }),
      position: now + converted.length / 1000,
      createdAt: page.createdAt,
      updatedAt: page.updatedAt ?? page.createdAt,
    });
    onProgress?.(converted.length / total / 2);
  }

  let stored = 0;
  for (const [path, { id, name: fileName, pageId }] of files.found) {
    const blob = await archive.readBlob(path);
    await attachments.add(new File([blob], fileName), { id, pageId });
    onProgress?.(0.5 + ++stored / files.found.size / 2);
  }
  await notes.createAll(converted);

  const used = new Set([
    ...byPath.keys(),
    ...files.found.keys(),
    ...files.skipped.keys(),
  ]);
  const unused = [...archive.files.keys()].filter(
    (path) => !used.has(path) && !isHidden(path) && !path.endsWith(METADATA_FILE),
  );
  return {
    rootId: converted[0]?.id ?? "",
    pages: converted.length,
    attachments: files.found.size,
    skipped: [
      ...files.skipped.values(),
      ...unused.map((path) => ({ name: nameOf(path), reason: "unused" as const })),
    ],
  };
}

/** Lampiran yang dirujuk halaman-halaman di dalam ZIP. */
class FileCollector {
  readonly found = new Map<string, Found>();
  readonly skipped = new Map<string, ImportResult["skipped"][number]>();
  readonly #archive: Archive;

  constructor(archive: Archive) {
    this.#archive = archive;
  }

  find(from: string, href: string, pageId: ID): Found | undefined {
    const path = resolvePath(from, href);
    if (!path || path.endsWith("/")) return undefined;
    const existing = this.found.get(path);
    if (existing || this.skipped.has(path)) return existing;

    const file = this.#archive.files.get(path);
    if (!file) {
      // Selain lampiran, alamat seperti ini dapat berupa halaman yang tidak ikut diekspor.
      if (/(?:^|\/)files\//.test(path)) this.#skip(path, "missing");
      return undefined;
    }
    try {
      const { name, mimeType } = inspectFile({ name: nameOf(path), size: file.size });
      const found = { id: newId(), name, isImage: isImage(mimeType), pageId };
      this.found.set(path, found);
      return found;
    } catch (error) {
      if (!(error instanceof FileRejectedError)) throw error;
      this.#skip(path, error.reason);
      return undefined;
    }
  }

  #skip(path: string, reason: SkipReason): void {
    this.skipped.set(path, { name: nameOf(path), reason });
  }
}

async function readMetadata(archive: Archive) {
  const path = [...archive.files.keys()].find(
    (candidate) => nameOf(candidate) === METADATA_FILE && !isHidden(candidate),
  );
  return path === undefined
    ? undefined
    : parseMetadata(await archive.readText(path), path.slice(0, -METADATA_FILE.length));
}

async function convert(
  archive: Archive,
  { path, name }: PlannedPage,
  references: ImportReferences,
): Promise<{ title: string; content: RichTextNode }> {
  if (path === undefined) return { title: name, content: EMPTY_DOCUMENT };
  if ((archive.files.get(path)?.size ?? 0) > MAX_DOCUMENT_BYTES) {
    throw new FileRejectedError(nameOf(path), "too-large");
  }
  const source = await archive.readText(path);
  const convertSource = /\.html?$/i.test(path) ? importHtml : importMarkdown;
  const { title, content } = convertSource(source, references);
  return { title: title || name, content };
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
