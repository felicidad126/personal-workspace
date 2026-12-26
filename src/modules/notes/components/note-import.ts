import { html, nothing, render } from "lit-html";
import { FileRejectedError } from "@/core/errors";
import type { ID } from "@/core/types";
import type { AttachmentService } from "@/modules/attachments";
import { openDialog } from "@/shared/components/dialog";
import type { OpenArchive } from "../model/archive";
import type { ImportResult, SkipReason } from "../services/archive-import";
import type { NoteService } from "../services/note-service";

const MAX_IMPORT_BYTES = 5_000_000;
const DOCUMENTS = [".md", ".markdown", ".txt", ".html", ".htm"];
export const IMPORTED_FILES = [...DOCUMENTS, ".zip"].join(",");

export interface ImportDeps {
  notes: NoteService;
  attachments: AttachmentService;
  openArchive: OpenArchive;
  /** `done` dari 0 sampai 1. */
  onProgress: (done: number) => void;
  notify: (message: string) => void;
  onError: (error: unknown) => void;
}

/**
 * Mengimpor file pilihan pengguna satu per satu, dan mengembalikan halaman yang sebaiknya
 * dibuka. File yang gagal dilaporkan tanpa menghentikan yang lain.
 */
export async function importFiles(
  files: readonly File[],
  deps: ImportDeps,
): Promise<ID | undefined> {
  const imported: ID[] = [];
  for (const [index, file] of files.entries()) {
    const onProgress = (done: number) => {
      deps.onProgress((index + done) / files.length);
    };
    try {
      const isArchive = file.name.toLowerCase().endsWith(".zip");
      const id = isArchive
        ? await importZip(file, { ...deps, onProgress })
        : await importNote(file, deps.notes);
      imported.push(id);
    } catch (error) {
      deps.onError(error);
    }
    onProgress(1);
  }
  if (files.length === 1) return imported[0];
  if (imported.length > 0) deps.notify(`${imported.length} file diimpor.`);
  return undefined;
}

/** Membuat catatan dari file Markdown atau HTML. */
async function importNote(file: File, notes: NoteService): Promise<ID> {
  const { baseName, extension } = splitName(file.name);
  if (!DOCUMENTS.includes(extension)) {
    throw new FileRejectedError(file.name, "unsupported");
  }
  if (file.size > MAX_IMPORT_BYTES) throw new FileRejectedError(file.name, "too-large");

  // Dimuat saat dipakai: konverternya membawa parser Markdown dan skema editor.
  const [source, { importHtml, importMarkdown }] = await Promise.all([
    file.text(),
    import("../services/document-converter"),
  ]);
  const convert = extension.startsWith(".htm") ? importHtml : importMarkdown;
  const { title, content } = convert(source);
  return (await notes.create({ title: title || baseName, content })).id;
}

async function importZip(file: File, deps: ImportDeps): Promise<ID> {
  const [archive, { importArchive }] = await Promise.all([
    deps.openArchive(file),
    import("../services/archive-import"),
  ]);
  const name = splitName(file.name).baseName.replace(/-space-export$/, "");
  const result = await importArchive(archive, name, deps);
  const summary = `${result.pages} halaman dan ${result.attachments} lampiran diimpor.`;
  if (result.skipped.length > 0) await showSkipped(summary, result.skipped);
  else deps.notify(summary);
  return result.rootId;
}

function splitName(name: string): { baseName: string; extension: string } {
  const [, baseName = name, extension = ""] = /^(.*)(\.[^.]+)$/.exec(name) ?? [];
  return { baseName, extension: extension.toLowerCase() };
}

const SKIP_REASONS: Record<SkipReason, string> = {
  missing: "Disebut di halaman, tetapi tidak ada di dalam ZIP",
  unsupported: "Jenis file tidak didukung",
  "too-large": "Lebih dari 25 MB",
  empty: "File kosong",
  unused: "Tidak dipakai di halaman mana pun",
};

const showSkipped = (summary: string, skipped: ImportResult["skipped"]) =>
  openDialog((dialog, close) => {
    const groups = Object.entries(SKIP_REASONS).flatMap(([reason, label]) => {
      const names = skipped.filter((file) => file.reason === reason);
      return names.length > 0 ? [{ reason, label, names }] : [];
    });
    render(
      html`
        <h1>Impor selesai, ${skipped.length} file tidak ikut</h1>
        <p>${summary}</p>
        <div
          class="skipped-files"
          tabindex="0"
          role="group"
          aria-label="File yang tidak ikut"
        >
          ${groups.map(
            ({ reason, label, names }) => html`
              <h2>${label}</h2>
              ${
                reason === "missing"
                  ? html`<p>
                      Untuk membawanya, ekspor lagi dari Docmost dengan pilihan “Include
                      attachments” menyala.
                    </p>`
                  : nothing
              }
              <ul>
                ${names.map(({ name }) => html`<li>${name}</li>`)}
              </ul>
            `,
          )}
        </div>
        <div class="dialog-actions">
          <button
            class="button"
            data-variant="primary"
            type="button"
            autofocus
            @click=${() => {
              close();
            }}
          >
            Buka halamannya
          </button>
        </div>
      `,
      dialog,
    );
  });
