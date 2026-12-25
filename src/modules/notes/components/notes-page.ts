import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import { createStore, type Store } from "@/core/utilities";
import { emptyState } from "@/shared/components/empty-state";
import { chevronDownIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { pageHeader } from "@/shared/components/page-header";
import { segmented } from "@/shared/components/segmented";
import { select } from "@/shared/components/select";
import { formatDateTime } from "@/shared/format";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import { NOTE_TEMPLATES } from "../model/note-template";
import { titleOf, type Page } from "../model/page";
import { excerptOf } from "../model/rich-text";
import type { NewNote, NoteProperties, NoteService } from "../services/note-service";
import type { NoteSessions } from "../services/note-session";
import { deleteItem, noteFlagItems } from "./note-actions";
import { IMPORTED_FILES, importNote } from "./note-files";

type NotesView = "active" | "pinned" | "archived";

export interface NotesFilter {
  view: NotesView;
  tag: string;
}

/** Dibuat sekali agar pilihan pengguna bertahan saat kembali dari sebuah catatan. */
export const createNotesFilter = (): Store<NotesFilter> =>
  createStore<NotesFilter>({ view: "active", tag: "" });

export interface NotesPageDeps {
  notes: NoteService;
  sessions: NoteSessions;
  events: EventBus<DomainEvent>;
  filter: Store<NotesFilter>;
  openNote: (id: ID) => void;
  onError: (error: unknown) => void;
}

type NoteSummary = Omit<Page, "content"> & { excerpt: string };

interface NotesPageState extends NotesFilter {
  /** `undefined` sampai pemuatan pertama selesai. */
  notes: NoteSummary[] | undefined;
}

const VIEWS: readonly { value: NotesView; label: string }[] = [
  { value: "active", label: "Aktif" },
  { value: "pinned", label: "Disematkan" },
  { value: "archived", label: "Arsip" },
];

const EMPTY_VIEWS: Record<NotesView, { title: string; description: string }> = {
  active: {
    title: "Belum ada catatan",
    description: "Buat catatan baru, atau impor file Markdown atau HTML yang sudah ada.",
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
  const { notes, sessions, events, filter, openNote, onError } = deps;
  const store = createStore<NotesPageState>({ notes: undefined, ...filter.get() });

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
  const create = (input?: NewNote) => {
    notes
      .create(input)
      .then(({ id }) => {
        openNote(id);
      })
      .catch(onError);
  };
  const pickImport = () => {
    root.querySelector<HTMLInputElement>("input[type=file]")?.click();
  };
  const importFile = ({ currentTarget }: Event) => {
    const input = currentTarget as HTMLInputElement;
    const [file] = input.files ?? [];
    if (!file) return;
    importNote(file, notes)
      .then(({ id }) => {
        openNote(id);
      })
      .catch(onError);
    input.value = "";
  };
  const actions = {
    update: (id: ID, properties: NoteProperties) => {
      sessions.update(id, properties).catch(onError);
    },
    remove: (id: ID) => {
      sessions.delete(id).catch(onError);
    },
  };

  const createControls = html`
    <div class="button-row">
      <button
        class="button"
        data-variant="primary"
        type="button"
        @click=${() => {
          create();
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
              create(template.create(new Date()));
            },
          })),
          { label: "Impor Markdown atau HTML…", onSelect: pickImport },
        ],
      })}
      <input
        type="file"
        hidden
        aria-label="File untuk diimpor"
        accept=${IMPORTED_FILES}
        @change=${importFile}
      />
    </div>
  `;

  const listItem = (note: NoteSummary): TemplateResult => html`
    <li class="note-item">
      <div class="note-summary">
        <a href="#/notes/${note.id}">${titleOf(note)}</a>
        ${note.excerpt ? html`<p class="note-excerpt">${note.excerpt}</p>` : nothing}
        <p class="note-meta">
          ${note.pinned ? html`<strong>Disematkan</strong>` : nothing}
          <span>Diubah ${formatDateTime(note.updatedAt)}</span>
          ${note.tags.map((tag) => html`<span>#${tag}</span>`)}
        </p>
      </div>
      ${menuButton({
        id: `note-menu-${note.id}`,
        className: "icon-button",
        content: html`
          ${moreIcon}<span class="visually-hidden">Tindakan untuk ${titleOf(note)}</span>
        `,
        items: [...noteFlagItems(note, actions), deleteItem(note, actions)],
      })}
    </li>
  `;

  const results = ({ notes: all, view, tag }: NotesPageState) => {
    if (!all) return nothing;
    const visible = filterNotes(all, { view, tag });
    if (visible.length > 0) {
      return html`
        <ul class="note-list">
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
      <div class="page">
        ${pageHeader("Catatan")} ${createControls}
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

  return () => {
    stopLoading();
    unmount();
  };
}
