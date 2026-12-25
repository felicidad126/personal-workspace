import type { ID } from "@/core/types";
import { confirmAction } from "@/shared/components/dialog";
import type { MenuItem } from "@/shared/components/menu";
import { titleOf, type Page } from "../model/page";
import type { NoteProperties } from "../services/note-service";

type NoteInfo = Pick<Page, "id" | "title" | "pinned" | "archived">;

interface NoteActions {
  update: (id: ID, properties: NoteProperties) => void;
  remove: (id: ID) => void;
}

/** Tindakan yang sama di daftar dan di halaman catatan. */
export const noteFlagItems = (
  { id, pinned, archived }: NoteInfo,
  { update }: Pick<NoteActions, "update">,
): MenuItem[] => [
  {
    label: pinned ? "Lepas sematan" : "Sematkan",
    onSelect: () => {
      update(id, { pinned: !pinned });
    },
  },
  {
    label: archived ? "Pulihkan dari arsip" : "Arsipkan",
    onSelect: () => {
      update(id, { archived: !archived });
    },
  },
];

export const deleteItem = (note: NoteInfo, { remove }: Pick<NoteActions, "remove">) => ({
  label: "Hapus…",
  danger: true,
  onSelect: () => {
    void confirmAction({
      title: "Hapus catatan ini?",
      message: `“${titleOf(note)}” akan dihapus permanen.`,
      confirmLabel: "Hapus catatan",
    }).then((confirmed) => {
      if (confirmed) remove(note.id);
    });
  },
});
