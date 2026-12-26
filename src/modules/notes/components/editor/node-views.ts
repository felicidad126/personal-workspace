import type { NodeViewRenderer } from "@tiptap/core";
import { html, render } from "lit-html";
import { SyncError } from "@/core/errors";
import type { ID } from "@/core/types";
import type { AttachmentService, AttachmentUrls } from "@/modules/attachments";
import { fileIcon } from "@/shared/components/icons";
import { downloadBlob } from "@/shared/download";
import { formatBytes } from "@/shared/format";
import type { NoteDirectory } from "../../services/note-directory";

/** Kontrol di dalam node ditangani browser, bukan editor. */
const isControlEvent = ({ target }: Event): boolean =>
  target instanceof Element && target.closest("a, button") !== null;

const missing = (message: string) => html`<p class="missing">${message}</p>`;

export const attachmentImageView =
  (urls: AttachmentUrls, onError: (error: unknown) => void): NodeViewRenderer =>
  ({ node }) => {
    const dom = document.createElement("div");
    dom.className = "attachment-image";
    const image = document.createElement("img");
    image.alt = node.attrs.alt as string;
    image.addEventListener("error", () => {
      render(missing("Gambar tidak dapat ditampilkan"), dom);
    });
    dom.append(image);

    urls
      .resolve(node.attrs.attachmentId as ID)
      .then((url) => {
        if (url) image.src = url;
        else {
          image.remove();
          render(missing("Gambar tidak ditemukan"), dom);
        }
      })
      .catch((error: unknown) => {
        if (!(error instanceof SyncError)) {
          onError(error);
          return;
        }
        image.remove();
        const text = "Gambar ini belum diunduh. Buka lagi setelah tersambung ke server.";
        render(missing(text), dom);
      });

    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        if (next.attrs.attachmentId !== node.attrs.attachmentId) return false;
        image.alt = next.attrs.alt as string;
        return true;
      },
    };
  };

export const attachmentFileView =
  (attachments: AttachmentService, onError: (error: unknown) => void): NodeViewRenderer =>
  ({ node }) => {
    const id = node.attrs.attachmentId as ID;
    const dom = document.createElement("div");
    dom.className = "attachment-file";

    const download = async (name: string) => {
      const blob = await attachments.getBlob(id);
      if (blob) downloadBlob(blob, name);
      else render(missing("Isi lampiran tidak ditemukan"), dom);
    };

    attachments
      .get(id)
      .then((attachment) => {
        render(
          attachment
            ? html`
                ${fileIcon}
                <span class="attachment-name">${attachment.name}</span>
                <span class="attachment-size">${formatBytes(attachment.size)}</span>
                <button
                  class="button"
                  type="button"
                  @click=${() => {
                    download(attachment.name).catch(onError);
                  }}
                >
                  Unduh<span class="visually-hidden"> ${attachment.name}</span>
                </button>
              `
            : missing("Lampiran tidak ditemukan"),
          dom,
        );
      })
      .catch(onError);

    return { dom, stopEvent: isControlEvent, ignoreMutation: () => true };
  };

export const pageLinkView =
  (directory: NoteDirectory): NodeViewRenderer =>
  ({ node }) => {
    const id = node.attrs.pageId as ID;
    const dom = document.createElement("span");
    const draw = () => {
      const title = directory.title(id);
      render(
        title === undefined
          ? html`<span class="missing">
              ${directory.isLoaded ? "Catatan dihapus" : "Memuat…"}
            </span>`
          : html`<a class="page-link" href="#/notes/${id}">${title}</a>`,
        dom,
      );
    };
    draw();
    return {
      dom,
      stopEvent: isControlEvent,
      ignoreMutation: () => true,
      destroy: directory.subscribe(draw),
    };
  };
