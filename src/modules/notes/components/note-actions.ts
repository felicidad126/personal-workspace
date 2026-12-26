import type { ID } from "@/core/types";
import { confirmAction } from "@/shared/components/dialog";
import type { MenuItem } from "@/shared/components/menu";
import { titleOf, type Page } from "../model/page";
import type { NoteDirectory } from "../services/note-directory";
import type { NewNote, NoteProperties, NoteService } from "../services/note-service";
import type { NoteSessions } from "../services/note-session";
import { pickParent, TOP_LEVEL } from "./page-picker";

type NoteInfo = Pick<Page, "id" | "title" | "pinned" | "archived">;

export interface NoteActionDeps {
  notes: NoteService;
  sessions: NoteSessions;
  directory: NoteDirectory;
  openNote: (id: ID) => void;
  notify: (message: string) => void;
  onError: (error: unknown) => void;
}

/** Tindakan yang sama di sidebar, di daftar, dan di halaman catatan. */
export class NoteActions {
  readonly #deps: NoteActionDeps;

  constructor(deps: NoteActionDeps) {
    this.#deps = deps;
  }

  /** Membuat catatan lalu membukanya. */
  create(input?: NewNote): void {
    this.#run(async () => {
      const { id } = await this.#deps.notes.create(input);
      this.#deps.openNote(id);
    });
  }

  createWithin(parentId: ID): void {
    const projectId = this.#deps.directory.get(parentId)?.projectId;
    this.create({ parentId, ...(projectId && { projectId }) });
  }

  update(id: ID, properties: NoteProperties): void {
    this.#run(() => this.#deps.sessions.update(id, properties));
  }

  /** Letak halaman: menambah isi, memindahkan, dan mengurutkan. */
  placeItems({ id, archived }: NoteInfo): MenuItem[] {
    if (archived) return [];
    const siblings = this.#siblingsOf(id);
    const index = siblings.indexOf(id);
    return [
      {
        label: "Tambah halaman di dalam",
        onSelect: () => {
          this.createWithin(id);
        },
      },
      {
        label: "Pindahkan ke…",
        onSelect: () => {
          this.#run(() => this.#askToMove(id));
        },
      },
      {
        label: "Naikkan",
        disabled: index <= 0,
        onSelect: () => {
          this.#run(() => this.#shift(id, index - 1));
        },
      },
      {
        label: "Turunkan",
        disabled: index === siblings.length - 1,
        onSelect: () => {
          this.#run(() => this.#shift(id, index + 1));
        },
      },
    ];
  }

  flagItems({ id, pinned, archived }: NoteInfo): MenuItem[] {
    return [
      {
        label: pinned ? "Lepas sematan" : "Sematkan",
        onSelect: () => {
          this.update(id, { pinned: !pinned });
        },
      },
      {
        label: archived ? "Pulihkan dari arsip" : "Arsipkan",
        onSelect: () => {
          this.update(id, { archived: !archived });
        },
      },
    ];
  }

  /** `onDeleted` menerima ID semua halaman yang ikut terhapus. */
  deleteItem(note: NoteInfo, onDeleted?: (ids: readonly ID[]) => void): MenuItem {
    return {
      label: "Hapus…",
      danger: true,
      onSelect: () => {
        this.#run(async () => {
          const ids = await this.#askToDelete(note);
          if (ids) onDeleted?.(ids);
        });
      },
    };
  }

  async #askToDelete(note: NoteInfo): Promise<readonly ID[] | undefined> {
    const { directory, sessions } = this.#deps;
    // Tanpa susunan yang lengkap, jumlah yang disebut di dialog bisa keliru.
    await directory.load();
    const within = directory.tree(note.archived).descendantsOf(note.id);
    const confirmed = await confirmAction({
      title: "Hapus catatan ini?",
      message:
        within.length > 0
          ? `“${titleOf(note)}” beserta ${within.length} halaman di dalamnya akan dihapus permanen.`
          : `“${titleOf(note)}” akan dihapus permanen.`,
      confirmLabel: within.length > 0 ? "Hapus semuanya" : "Hapus catatan",
    });
    if (!confirmed) return undefined;
    const ids = within.map(({ id }) => id);
    await sessions.delete(note.id, ids);
    return [note.id, ...ids];
  }

  async #askToMove(id: ID): Promise<void> {
    const { notes, directory, notify } = this.#deps;
    const chosen = await pickParent(directory, id);
    if (!chosen) return;
    const parentId = chosen === TOP_LEVEL ? undefined : chosen;
    await notes.move(id, { parentId });
    const target =
      parentId === undefined ? "tingkat teratas" : `“${directory.title(parentId) ?? ""}”`;
    notify(`“${directory.title(id) ?? ""}” dipindahkan ke ${target}.`);
  }

  /** Memindahkan ke urutan `index` di antara saudaranya. */
  async #shift(id: ID, index: number): Promise<void> {
    const { notes, directory, notify } = this.#deps;
    const others = this.#siblingsOf(id).filter((sibling) => sibling !== id);
    await notes.move(id, {
      parentId: directory.tree().parentOf(id)?.id,
      before: others[index],
    });
    notify(
      `“${directory.title(id) ?? ""}” sekarang di urutan ${index + 1} dari ${others.length + 1}.`,
    );
  }

  #siblingsOf(id: ID): ID[] {
    const tree = this.#deps.directory.tree();
    return tree.childrenOf(tree.parentOf(id)?.id).map((page) => page.id);
  }

  #run(action: () => Promise<unknown>): void {
    action().catch(this.#deps.onError);
  }
}
