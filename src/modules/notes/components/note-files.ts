import type { ID } from "@/core/types";
import { cleanFileName, isImage, type AttachmentService } from "@/modules/attachments";
import { downloadBlob } from "@/shared/download";
import { titleOf, type Page } from "../model/page";
import { walkNodes } from "../model/rich-text";
import type { ExportReferences } from "../services/document-converter";
import type { NoteService } from "../services/note-service";

export type ExportFormat = "markdown" | "html";

// Dimuat saat dipakai: konverternya membawa parser Markdown dan skema editor.
const loadConverter = () => import("../services/document-converter");

export interface ExportDeps {
  notes: NoteService;
  attachments: AttachmentService;
}

/** Mengunduh catatan. Mengembalikan jumlah lampiran yang tidak ikut di dalam file. */
export async function exportNote(
  page: Page,
  format: ExportFormat,
  deps: ExportDeps,
): Promise<number> {
  const [{ exportHtml, exportMarkdown }, { references, omitted }] = await Promise.all([
    loadConverter(),
    collectReferences(page, format, deps),
  ]);
  const isHtml = format === "html";
  const convert = isHtml ? exportHtml : exportMarkdown;
  const type = isHtml ? "text/html" : "text/markdown";
  downloadBlob(
    new Blob([convert(page.title, page.content, references)], { type }),
    `${cleanFileName(titleOf(page))}.${isHtml ? "html" : "md"}`,
  );
  return omitted;
}

/** HTML memuat gambar di dalam filenya; Markdown hanya menyebut nama filenya. */
async function collectReferences(
  page: Page,
  format: ExportFormat,
  { notes, attachments }: ExportDeps,
): Promise<{ references: ExportReferences; omitted: number }> {
  const titles = new Map<ID, string>();
  const files = new Map<ID, { name: string; src: string }>();
  let omitted = 0;

  for (const { attrs } of walkNodes(page.content)) {
    if (typeof attrs?.pageId === "string") {
      const linked = await notes.get(attrs.pageId);
      if (linked) titles.set(linked.id, titleOf(linked));
    }
    if (typeof attrs?.attachmentId === "string" && !files.has(attrs.attachmentId)) {
      const attachment = await attachments.get(attrs.attachmentId);
      if (!attachment) continue;
      const { id, name, mimeType } = attachment;
      const blob =
        format === "html" && isImage(mimeType)
          ? await attachments.getBlob(id)
          : undefined;
      if (!blob) omitted += 1;
      files.set(id, {
        name,
        src: blob ? await toDataUrl(blob) : encodeURIComponent(name),
      });
    }
  }
  return {
    references: {
      pageTitle: (id) => titles.get(id),
      attachment: (id) => files.get(id),
    },
    omitted,
  };
}

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      resolve(reader.result as string);
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("Blob gagal dibaca"));
    });
    reader.readAsDataURL(blob);
  });
