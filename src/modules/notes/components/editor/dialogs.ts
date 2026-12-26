import type { Editor } from "@tiptap/core";
import type { ID } from "@/core/types";
import { askText } from "@/shared/components/dialog";
import { normalizeLink } from "../../model/link";
import type { NoteDirectory } from "../../services/note-directory";
import { pickPage } from "../page-picker";

/** Menambah, mengubah, atau menghapus tautan pada pilihan. */
export async function editLink(editor: Editor): Promise<void> {
  const current = editor.getAttributes("link").href as string | undefined;
  const input = await askText({
    title: current ? "Ubah tautan" : "Tambah tautan",
    label: "Alamat",
    value: current ?? "",
    confirmLabel: "Simpan",
    hint: current ? "Kosongkan untuk menghapus tautan." : "Contoh: https://contoh.id",
    validate: (value) =>
      (current && !value.trim()) || normalizeLink(value)
        ? undefined
        : "Masukkan alamat web atau email yang valid.",
  });
  if (input === undefined || editor.isDestroyed) return;

  const chain = editor.chain().focus().extendMarkRange("link");
  const href = normalizeLink(input);
  if (!href) chain.unsetLink().run();
  else if (current || !editor.state.selection.empty) chain.setLink({ href }).run();
  else {
    const link = { type: "text", text: href, marks: [{ type: "link", attrs: { href } }] };
    chain.insertContent(link).run();
  }
}

export async function editAltText(editor: Editor): Promise<void> {
  const alt = await askText({
    title: "Teks alternatif",
    label: "Isi gambar",
    value: editor.getAttributes("attachmentImage").alt as string,
    confirmLabel: "Simpan",
    hint: "Dibacakan kepada pengguna yang tidak dapat melihat gambarnya.",
  });
  if (alt === undefined || editor.isDestroyed) return;
  editor.chain().focus().updateAttributes("attachmentImage", { alt: alt.trim() }).run();
}

export async function linkPage(
  editor: Editor,
  directory: NoteDirectory,
  currentId: ID,
): Promise<void> {
  const pageId = await pickPage(directory, currentId);
  if (pageId) insertPageLink(editor, pageId);
}

export function insertPageLink(editor: Editor, pageId: ID): void {
  if (editor.isDestroyed) return;
  editor
    .chain()
    .focus()
    .insertContentAt(editor.state.selection.to, [
      { type: "pageLink", attrs: { pageId } },
      { type: "text", text: " " },
    ])
    .run();
}
