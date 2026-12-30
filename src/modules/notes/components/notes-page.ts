import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import { createStore, type Store } from "@/core/utilities";
import { emptyState } from "@/shared/components/empty-state";
import { chevronDownIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { pageHeader } from "@/shared/components/page-header";
import { progressBar } from "@/shared/components/progress-bar";
import { segmented } from "@/shared/components/segmented";
import { select } from "@/shared/components/select";
import { formatDateTime } from "@/shared/format";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import { NOTE_TEMPLATES } from "../model/note-template";
import { titleOf, type Page } from "../model/page";
import { excerptOf } from "../model/rich-text";
import type { NoteDirectory } from "../services/note-directory";
import type { NoteActions } from "./note-actions";
import { IMPORTED_FILES, importFiles, type ImportDeps } from "./note-import";

type NotesView = "active" | "pinned" | "archived";

export interface NotesFilter {
  view: NotesView;
  tag: string;
}

/** Dibuat sekali agar pilihan pengguna bertahan saat kembali dari sebuah catatan. */
export const createNotesFilter = (): Store<NotesFilter> =>
  createStore<NotesFilter>({ view: "active", tag: "" });

export interface NotesPageDeps extends Omit<ImportDeps, "onProgress"> {
  directory: NoteDirectory;
  actions: NoteActions;
  events: EventBus<DomainEvent>;
  filter: Store<NotesFilter>;
  openNote: (id: ID) => void;
}

type NoteSummary = Omit<Page, "content"> & { excerpt: string };

interface NotesPageState extends NotesFilter {
  /** `undefined` sampai pemuatan pertama selesai. */
  notes: NoteSummary[] | undefined;
  /** Bagian impor yang sudah selesai, dari 0 sampai 1. */
  importing?: number | undefined;
}

const VIEWS: readonly { value: NotesView; label: string }[] = [
  { value: "active", label: "Aktif" },
  { value: "pinned", label: "Disematkan" },
  { value: "archived", label: "Arsip" },
];

const EMPTY_VIEWS: Record<NotesView, { title: string; description: string }> = {
  active: {
    title: "Belum ada catatan",
    description:
      "Buat catatan baru, atau impor file Markdown, HTML, atau ZIP dari Docmost.",
  },
  pinned: {
    title: "Belum ada yang disematkan",
    description: "Sematkan catatan penting agar selalu tampil paling atas.",
  },
  archived: {
    title: "Arsip kosong",
    description: "Catatan yang diarsipkan tersimpan di sini dan dapat dipulihkan.",
  },
};

export function filterNotes<T extends Pick<Page, "pinned" | "archived" | "tags">>(
  notes: readonly T[],
  { view, tag }: NotesFilter,
): T[] {
  const visible = notes.filter(
    (note) =>
      note.archived === (view === "archived") &&
      (view !== "pinned" || note.pinned) &&
      (!tag || note.tags.includes(tag)),
  );
  return [
    ...visible.filter(({ pinned }) => pinned),
    ...visible.filter(({ pinned }) => !pinned),
  ];
}

export function mountNotesPage(root: HTMLElement, deps: NotesPageDeps): Unmount {
  const { notes, directory, actions, events, filter, openNote, onError } = deps;
  const store = createStore<NotesPageState>({ notes: undefined, ...filter.get() });
  let isMounted = true;

  const load = async () => {
    const pages = await notes.list();
    store.set({
      notes: pages.map(({ content, ...page }) => ({
        ...page,
        excerpt: excerptOf(content, 140),
      })),
    });
  };
  const setFilter = (changes: Partial<NotesFilter>) => {
    filter.set(changes);
    store.set(changes);
  };
  const pickImport = () => {
    root.querySelector<HTMLInputElement>("input[type=file]")?.click();
  };
  const runImport = async (files: File[]) => {
    store.set({ importing: 0 });
    const onProgress = (importing: number) => {
      store.set({ importing });
    };
    const id = await importFiles(files, { ...deps, onProgress });
    store.set({ importing: undefined });
    // Pengguna yang sudah membuka halaman lain tidak dipindahkan lagi.
    if (id && isMounted) openNote(id);
  };
  const onFilesPicked = ({ currentTarget }: Event) => {
    const input = currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length > 0) runImport(files).catch(onError);
  };
  const createControls = html`
    <div class="button-row">
      <button
        class="button"
        data-variant="primary"
        type="button"
        @click=${() => {
          actions.create();
        }}
      >
        Catatan baru
      </button>
      ${menuButton({
        id: "new-note-menu",
        className: "button",
        content: html`Lainnya ${chevronDownIcon}`,
        items: [
          ...NOTE_TEMPLATES.map((template) => ({
            label: template.label,
            onSelect: () => {
              actions.create(template.create(new Date()));
            },
          })),
          { label: "Impor Markdown, HTML, atau ZIP…", onSelect: pickImport },
        ],
      })}
      <input
        type="file"
        hidden
        multiple
        aria-label="File untuk diimpor"
        accept=${IMPORTED_FILES}
        @change=${onFilesPicked}
      />
    </div>
  `;

  const listItem = (note: NoteSummary): TemplateResult => {
    const path = directory.pathOf(note.id);
    return html`
      <li class="note-item">
        <div class="note-summary">
          <a href="#/notes/${note.id}">${titleOf(note)}</a>
          ${note.excerpt ? html`<p class="note-excerpt">${note.excerpt}</p>` : nothing}
          <p class="note-meta">
            ${note.pinned ? html`<strong>Disematkan</strong>` : nothing}
            ${path ? html`<span>di ${path}</span>` : nothing}
            <span>Diubah ${formatDateTime(note.updatedAt)}</span>
            ${note.tags.map((tag) => html`<span>#${tag}</span>`)}
          </p>
        </div>
        ${menuButton({
          id: `note-menu-${note.id}`,
          className: "icon-button",
          content: html`
            ${moreIcon}<span class="visually-hidden"
              >Tindakan untuk ${titleOf(note)}</span
            >
          `,
          items: () => [
            ...actions.placeItems(note),
            ...actions.flagItems(note),
            actions.deleteItem(note),
          ],
        })}
      </li>
    `;
  };

  const results = ({ notes: all, view, tag }: NotesPageState) => {
    if (!all) return nothing;
    const visible = filterNotes(all, { view, tag });
    if (visible.length > 0) {
      return html`
        <ul class="note-list card">
          ${repeat(visible, ({ id }) => id, listItem)}
        </ul>
      `;
    }
    return emptyState(
      tag
        ? {
            title: `Tidak ada catatan dengan tag #${tag}`,
            description: "Pilih tag atau tampilan lain untuk melihat catatan lainnya.",
          }
        : EMPTY_VIEWS[view],
    );
  };

  const unmount = mountView(root, store, (state) => {
    // Tag yang sedang dipilih tetap ada di daftar walaupun catatan terakhirnya baru dihapus.
    const tags = new Set(state.notes?.flatMap((note) => note.tags));
    if (state.tag) tags.add(state.tag);
    return html`
      <div class="page page-wide">
        ${pageHeader("Catatan")} ${createControls}
        ${
          state.importing === undefined
            ? nothing
            : progressBar("Mengimpor…", state.importing)
        }
        <div class="filters">
          ${segmented({
            label: "Tampilan",
            options: VIEWS,
            value: state.view,
            onChange: (view) => {
              setFilter({ view });
            },
          })}
          ${
            tags.size > 0
              ? select({
                  label: "Tag",
                  options: [
                    { value: "", label: "Semua tag" },
                    ...[...tags].sort().map((tag) => ({ value: tag, label: `#${tag}` })),
                  ],
                  value: state.tag,
                  onChange: (tag) => {
                    setFilter({ tag });
                  },
                })
              : nothing
          }
        </div>
        ${results(state)}
      </div>
    `;
  });

  const stopLoading = keepLoaded(events, ["page.saved", "page.deleted"], load, onError);
  const stopFollowing = directory.subscribe(() => {
    store.set({});
  });

  return () => {
    isMounted = false;
    stopFollowing();
    stopLoading();
    unmount();
  };
}
