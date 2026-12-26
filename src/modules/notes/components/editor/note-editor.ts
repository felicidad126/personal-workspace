import { Editor, getSchema, type Extensions } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ValidationError } from "@/core/errors";
import type { ID } from "@/core/types";
import { AttachmentUrls, isImage, type AttachmentService } from "@/modules/attachments";
import { matchBlocks } from "../../model/merge-documents";
import type { RichTextNode } from "../../model/rich-text";
import {
  AttachmentFile,
  AttachmentImage,
  baseExtensions,
  PageLink,
} from "../../services/document-schema";
import type { NoteDirectory } from "../../services/note-directory";
import type { EditorActions } from "./block-types";
import { ANNOUNCEMENT, handleBlockShortcut } from "./blocks";
import { backspaceInSummary, enterDetails } from "./details";
import { attachmentFileView, attachmentImageView, pageLinkView } from "./node-views";
import { SlashMenu } from "./slash-menu";

export interface NoteEditorOptions {
  /** Elemen kosong yang tidak pernah di-render ulang oleh lit-html. */
  host: HTMLElement;
  pageId: ID;
  content: RichTextNode;
  attachments: AttachmentService;
  directory: NoteDirectory;
  actions: EditorActions;
  onChange: (content: RichTextNode) => void;
  /** Isi, pilihan, atau fokus berubah, sehingga toolbar perlu digambar ulang. */
  onTransaction: () => void;
  onToolbarShortcut: () => void;
  onError: (error: unknown) => void;
}

/** Editor Tiptap untuk satu catatan, beserta penyisipan lampirannya. */
export class NoteEditor {
  readonly tiptap: Editor;
  /** Hasil tindakan terakhir yang hanya terlihat, untuk dibacakan pembaca layar. */
  announcement = "";
  readonly #options: NoteEditorOptions;
  readonly #urls: AttachmentUrls;
  readonly #extensions: Extensions;

  constructor(options: NoteEditorOptions) {
    const { host, content, attachments, directory, actions, onError } = options;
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
      Placeholder.configure({
        includeChildren: true,
        showOnlyCurrent: false,
        // CSS hanya menampilkannya di tingkat teratas dan di judul blok lipat.
        placeholder: ({ editor, node, pos, hasAnchor }) => {
          if (node.type.name === "detailsSummary") return "Judul blok lipat";
          const isShown = hasAnchor || (pos === 0 && editor.isEmpty);
          return isShown ? "Tulis sesuatu, atau ketik / untuk blok" : "";
        },
      }),
      SlashMenu.configure({ actions }),
    ];
    this.#extensions = extensions;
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
          if (enterDetails(this.tiptap, event)) return true;
          if (backspaceInSummary(this.tiptap, event)) return true;
          if (handleBlockShortcut(this.tiptap, event)) return true;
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
      onTransaction: ({ transaction }) => {
        const announcement: unknown = transaction.getMeta(ANNOUNCEMENT);
        if (typeof announcement === "string") this.announcement = announcement;
        options.onTransaction();
      },
      onFocus: options.onTransaction,
      onBlur: options.onTransaction,
    });
  }

  /**
   * Menyesuaikan isi dengan versi dari tempat lain. Hanya bagian yang berbeda yang diganti,
   * sehingga kursor dan fokus di bagian lain tidak berpindah.
   */
  replaceContent(content: RichTextNode): void {
    assertReadable(content, this.#extensions);
    const { state, view } = this.tiptap;
    const next = state.schema.nodeFromJSON(content);
    const { tr } = state;
    // Dari belakang, agar posisi bagian di depannya tetap berlaku.
    for (const { from, to, nextFrom, nextTo } of differences(state.doc, next).reverse()) {
      tr.replace(from, to, next.slice(nextFrom, nextTo));
    }
    // Bukan ketikan pengguna: tidak perlu disimpan, dan tidak ikut di-undo.
    view.dispatch(tr.setMeta("preventUpdate", true).setMeta("addToHistory", false));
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

interface Difference {
  from: number;
  to: number;
  nextFrom: number;
  nextTo: number;
}

/** Rentang terkecil yang harus diganti di setiap kelompok blok yang berbeda. */
function differences(current: ProseMirrorNode, next: ProseMirrorNode): Difference[] {
  const blocksOf = (doc: ProseMirrorNode) =>
    doc.children.map((block) => block.toJSON() as RichTextNode);
  const matches = matchBlocks(blocksOf(current), blocksOf(next));
  const found: Difference[] = [];
  let [index, nextIndex, position, nextPosition] = [0, 0, 0, 0];
  while (index <= current.childCount) {
    let [end, nextEnd] = [index, nextIndex];
    let [to, nextTo] = [position, nextPosition];
    for (; end < current.childCount && !matches.has(end); end += 1) {
      to += current.child(end).nodeSize;
    }
    const target = matches.get(end) ?? next.childCount;
    for (; nextEnd < target; nextEnd += 1) nextTo += next.child(nextEnd).nodeSize;

    const before = current.slice(position, to).content;
    const after = next.slice(nextPosition, nextTo).content;
    const start = before.findDiffStart(after);
    const last = before.findDiffEnd(after);
    if (start !== null && last) {
      // Awal dan akhir yang sama bisa bertumpuk, misalnya saat huruf kembar ditambahkan.
      const overlap = Math.max(0, start - Math.min(last.a, last.b));
      found.push({
        from: position + start,
        to: position + last.a + overlap,
        nextFrom: nextPosition + start,
        nextTo: nextPosition + last.b + overlap,
      });
    }
    if (end >= current.childCount) break;
    index = end + 1;
    nextIndex = nextEnd + 1;
    position = to + current.child(end).nodeSize;
    nextPosition = nextTo + next.child(nextEnd).nodeSize;
  }
  return found;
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
