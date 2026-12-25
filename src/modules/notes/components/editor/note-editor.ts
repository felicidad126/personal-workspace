import { Editor, getSchema, type Extensions } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { ValidationError } from "@/core/errors";
import type { ID } from "@/core/types";
import { AttachmentUrls, isImage, type AttachmentService } from "@/modules/attachments";
import type { RichTextNode } from "../../model/rich-text";
import {
  AttachmentFile,
  AttachmentImage,
  baseExtensions,
  PageLink,
} from "../../services/document-schema";
import type { NoteDirectory } from "../../services/note-directory";
import { attachmentFileView, attachmentImageView, pageLinkView } from "./node-views";

export interface NoteEditorOptions {
  /** Elemen kosong yang tidak pernah di-render ulang oleh lit-html. */
  host: HTMLElement;
  pageId: ID;
  content: RichTextNode;
  attachments: AttachmentService;
  directory: NoteDirectory;
  onChange: (content: RichTextNode) => void;
  /** Isi, pilihan, atau fokus berubah, sehingga toolbar perlu digambar ulang. */
  onTransaction: () => void;
  onToolbarShortcut: () => void;
  onError: (error: unknown) => void;
}

/** Editor Tiptap untuk satu catatan, beserta penyisipan lampirannya. */
export class NoteEditor {
  readonly tiptap: Editor;
  readonly #options: NoteEditorOptions;
  readonly #urls: AttachmentUrls;

  constructor(options: NoteEditorOptions) {
    const { host, content, attachments, directory, onError } = options;
    this.#options = options;
    this.#urls = new AttachmentUrls(attachments);

    const extensions: Extensions = [
      ...baseExtensions(),
      AttachmentImage.extend({
        addNodeView: () => attachmentImageView(this.#urls, onError),
      }),
      AttachmentFile.extend({
        addNodeView: () => attachmentFileView(attachments, onError),
      }),
      PageLink.extend({ addNodeView: () => pageLinkView(directory) }),
      Placeholder.configure({ placeholder: "Tulis sesuatu…" }),
    ];
    assertReadable(content, extensions);

    this.tiptap = new Editor({
      element: host,
      extensions,
      content,
      // Aturan CSS-nya ada di styles/editor.css.
      injectCSS: false,
      editorProps: {
        attributes: {
          "aria-label": "Isi catatan",
          "aria-description": "Tekan Alt+F10 untuk berpindah ke bilah alat.",
        },
        handleKeyDown: (_, event) => {
          if (!event.altKey || event.key !== "F10") return false;
          options.onToolbarShortcut();
          return true;
        },
        handlePaste: (_, { clipboardData }) => this.#acceptFiles(clipboardData),
        handleDrop: (view, event, _slice, isInternalMove) => {
          if (isInternalMove || !event.dataTransfer?.files.length) return false;
          const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (position) this.tiptap.commands.setTextSelection(position.pos);
          return this.#acceptFiles(event.dataTransfer);
        },
      },
      onUpdate: ({ editor }) => {
        options.onChange(editor.getJSON() as RichTextNode);
      },
      onTransaction: options.onTransaction,
      onFocus: options.onTransaction,
      onBlur: options.onTransaction,
    });
  }

  /** Menyimpan file sebagai lampiran, lalu menyisipkannya setelah pilihan. */
  async insertFiles(files: Iterable<File>): Promise<void> {
    const { attachments, pageId, onError } = this.#options;
    for (const file of files) {
      try {
        const { id, mimeType, name } = await attachments.add(file, { pageId });
        if (this.tiptap.isDestroyed) return;
        const node = isImage(mimeType)
          ? { type: "attachmentImage", attrs: { attachmentId: id, alt: altFrom(name) } }
          : { type: "attachmentFile", attrs: { attachmentId: id } };
        // Tanpa paragraf penutup, lampirannya sendiri yang terpilih, lalu tertimpa oleh
        // ketikan atau file berikutnya.
        this.tiptap
          .chain()
          .focus()
          .insertContentAt(this.tiptap.state.selection.to, [node, { type: "paragraph" }])
          .run();
      } catch (error) {
        onError(error);
      }
    }
  }

  destroy(): void {
    this.tiptap.destroy();
    this.#urls.dispose();
  }

  #acceptFiles(data: DataTransfer | null): boolean {
    const files = [...(data?.files ?? [])];
    // Aplikasi kantor menyertakan gambar dari teks yang disalin; teksnya yang dimaksud.
    if (files.length === 0 || data?.types.includes("text/plain")) return false;
    void this.insertFiles(files);
    return true;
  }
}

/** Nama file tanpa ekstensi sebagai teks alternatif awal, agar tidak pernah kosong. */
const altFrom = (fileName: string): string => fileName.replace(/\.[^.]+$/, "");

/**
 * Tiptap mengganti isi yang tidak dikenalnya dengan dokumen kosong, yang kemudian akan
 * tersimpan menimpa isi aslinya. Karena itu isi diperiksa sebelum editor dibuat.
 */
function assertReadable(content: RichTextNode, extensions: Extensions): void {
  try {
    getSchema(extensions).nodeFromJSON(content).check();
  } catch (error) {
    throw new ValidationError("Isi catatan tidak sesuai skema editor", { cause: error });
  }
}
