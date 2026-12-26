import { html, nothing, type TemplateResult } from "lit-html";
import type { DomainEvent, EventBus } from "@/core/events";
import { ValidationError } from "@/core/errors";
import type { ID } from "@/core/types";
import { createStore, toSingleLine } from "@/core/utilities";
import { ACCEPTED_FILES, type AttachmentService } from "@/modules/attachments";
import { mountTaskList, type ProjectOption, type TaskUiDeps } from "@/modules/tasks";
import { backIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { focusToolbar } from "@/shared/components/toolbar";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import { titleOf } from "../model/page";
import type { SaveStatus } from "../services/autosave-queue";
import type { NoteProperties, NoteService } from "../services/note-service";
import type { NoteSession, NoteSessions } from "../services/note-session";
import { NoteDirectory } from "../services/note-directory";
import type { NoteEditor } from "./editor";
import type * as editorModuleType from "./editor";
import { deleteItem, noteFlagItems } from "./note-actions";
import { exportNote, type ExportFormat } from "./note-files";
import { noteNotice } from "./note-notice";
import { projectSelect } from "./project-select";
import { tagInput } from "./tag-input";

export interface NotePageDeps {
  notes: NoteService;
  sessions: NoteSessions;
  attachments: AttachmentService;
  taskUi: TaskUiDeps;
  events: EventBus<DomainEvent>;
  openNote: (id: ID) => void;
  openList: () => void;
  onTitleChange: (title: string) => void;
  notify: (message: string) => void;
  onError: (error: unknown) => void;
}

interface NotePageState {
  phase: "loading" | "ready" | keyof typeof PROBLEMS;
  projects: ProjectOption[];
}

const STATUS_LABELS: Record<SaveStatus, string> = {
  saved: "Tersimpan",
  dirty: "Menyimpan…",
  saving: "Menyimpan…",
  retrying: "Gagal menyimpan, mencoba lagi…",
  failed: "Gagal menyimpan",
  conflict: "Tidak tersimpan",
};

const PROBLEMS = {
  missing: ["Catatan tidak ditemukan", "Catatan ini mungkin sudah dihapus."],
  failed: [
    "Catatan gagal dimuat",
    "Datanya tidak berubah. Muat ulang halaman untuk mencoba lagi.",
  ],
  unreadable: [
    "Catatan tidak dapat dibuka",
    "Isinya memakai format yang tidak dikenal versi aplikasi ini. Datanya tidak diubah.",
  ],
} as const;

type EditorModule = typeof editorModuleType;

// Dimuat terpisah agar halaman lain tidak ikut menanggung ukuran editor.
const loadEditorModule = (): Promise<EditorModule> => import("./editor");

export function mountNotePage(root: HTMLElement, id: ID, deps: NotePageDeps): Unmount {
  const { notes, sessions, attachments, taskUi, events, onError } = deps;
  const store = createStore<NotePageState>({ phase: "loading", projects: [] });
  const directory = new NoteDirectory(notes, events, onError);
  // Dibuat di luar template supaya lit-html tidak pernah menyentuh isi editor.
  const host = document.createElement("div");
  host.className = "editor-host";
  const tasksHost = document.createElement("div");
  tasksHost.className = "task-section";

  let isUnmounted = false;
  let session: NoteSession | undefined;
  let unsubscribeSession: (() => void) | undefined;
  let editor: NoteEditor | undefined;
  let editorModule: EditorModule | undefined;
  let editorVersion = -1;
  let unmountTasks: Unmount | undefined;
  let stopWaiting: (() => void) | undefined;

  const redraw = () => {
    store.set({});
  };

  /** Membuat editor untuk isi sesi saat ini, menggantikan yang lama bila ada. */
  const createEditor = (current: NoteSession) => {
    if (!editorModule) return;
    // Dilepas lebih dulu: penghancurannya bisa memicu penggambaran ulang.
    const previous = editor;
    editor = undefined;
    previous?.destroy();
    editorVersion = current.state.loadedVersion;
    try {
      editor = new editorModule.NoteEditor({
        host,
        pageId: id,
        content: current.state.page.content,
        attachments,
        directory,
        onChange: (content) => {
          current.edit({ content });
        },
        onTransaction: redraw,
        onToolbarShortcut: () => {
          const toolbar = root.querySelector<HTMLElement>(".editor-toolbar");
          if (toolbar) focusToolbar(toolbar);
        },
        onError,
      });
      store.set({ phase: "ready" });
    } catch (error) {
      showUnreadable(error);
    }
  };

  const showUnreadable = (error: unknown) => {
    if (!(error instanceof ValidationError)) throw error;
    console.error(error);
    store.set({ phase: "unreadable" });
  };

  /** Memuat isi sesi yang diganti dari luar editor. */
  const reloadEditor = (current: NoteSession) => {
    if (!editor || store.get().phase !== "ready") {
      createEditor(current);
      return;
    }
    editorVersion = current.state.loadedVersion;
    try {
      editor.replaceContent(current.state.page.content);
    } catch (error) {
      showUnreadable(error);
    }
  };

  const onSessionChange = (current: NoteSession) => {
    if (current.state.loadedVersion !== editorVersion) reloadEditor(current);
    deps.onTitleChange(titleOf(current.state.page));
    redraw();
  };

  const load = async () => {
    const others = Promise.all([loadEditorModule(), directory.load()]);
    const opened = await sessions.open(id);
    if (!opened) {
      others.catch(onError);
      if (isUnmounted) return;
      // Segera, sebelum menunggu yang lain, agar kabar kedatangannya tidak terlewat.
      waitForNote();
      store.set({ phase: "missing" });
      deps.onTitleChange("Catatan tidak ditemukan");
      return;
    }
    const [loadedModule] = await others;
    if (isUnmounted) {
      sessions.close(opened);
      return;
    }
    session = opened;
    editorModule = loadedModule;
    unsubscribeSession = opened.subscribe(() => {
      onSessionChange(opened);
    });
    onSessionChange(opened);
    unmountTasks = mountTaskList(tasksHost, taskUi, {
      scope: { pageId: id },
      addLabel: "Tambah tugas terkait",
      defaults: () => {
        const { projectId } = opened.state.page;
        return { pageId: id, ...(projectId && { projectId }) };
      },
    });

    const { title } = opened.state.page;
    // Catatan baru langsung siap diberi judul.
    if (!title && editor?.tiptap.isEmpty) {
      requestAnimationFrame(() => root.querySelector("textarea")?.focus());
    }
  };

  const startLoading = () => {
    load().catch((error: unknown) => {
      store.set({ phase: "failed" });
      onError(error);
    });
  };

  /** Catatan dari perangkat lain bisa tiba setelah halamannya dibuka. */
  const waitForNote = () => {
    stopWaiting = events.subscribe("page.saved", ({ id: savedId }) => {
      if (savedId !== id) return;
      stopWaiting?.();
      startLoading();
    });
  };

  const run = (action: () => Promise<unknown>) => () => {
    action().catch(onError);
  };

  const download = async (current: NoteSession, format: ExportFormat) => {
    const omitted = await exportNote(current.state.page, format, { notes, attachments });
    if (omitted > 0) {
      deps.notify(
        format === "markdown"
          ? "File Markdown hanya menyebut nama lampirannya. Untuk menyertakan gambar, pakai ekspor HTML."
          : "File HTML menyertakan gambar, tetapi lampiran lain hanya disebut namanya.",
      );
    }
  };

  const readyTemplate = (
    current: NoteSession,
    view: NoteEditor,
    { editorToolbar, bubbleMenu, editLink, editAltText, linkPage }: EditorModule,
  ): TemplateResult => {
    const { page, status } = current.state;
    const { tiptap } = view;
    const isActive =
      tiptap.isFocused || host.nextElementSibling?.contains(document.activeElement);
    const actions = {
      update: (_: ID, properties: NoteProperties) => {
        current.edit(properties);
      },
      remove: run(async () => {
        await sessions.delete(id);
        deps.openList();
      }),
    };
    const notice = noteNotice(current, {
      reload: run(() => current.reload()),
      saveAsCopy: run(async () => {
        deps.openNote((await sessions.saveAsCopy(current)).id);
      }),
    });

    return html`
      <div>
        <div class="note-bar">
          <a class="back-link" href="#/notes">${backIcon} Semua catatan</a>
          <span class="save-status" data-status=${status}>${STATUS_LABELS[status]}</span>
          ${menuButton({
            id: "note-menu",
            className: "icon-button",
            content: html`
              ${moreIcon}<span class="visually-hidden">Tindakan untuk catatan ini</span>
            `,
            items: [
              ...noteFlagItems(page, actions),
              {
                label: "Ekspor Markdown",
                onSelect: run(() => download(current, "markdown")),
              },
              { label: "Ekspor HTML", onSelect: run(() => download(current, "html")) },
              deleteItem(page, actions),
            ],
          })}
        </div>
        <div role="status">${notice}</div>
      </div>
      <textarea
        class="note-title"
        rows="1"
        aria-label="Judul"
        placeholder="Tanpa judul"
        .value=${page.title}
        @input=${({ currentTarget }: Event) => {
          const { value } = currentTarget as HTMLTextAreaElement;
          current.edit({ title: toSingleLine(value) });
        }}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          tiptap.commands.focus("start");
        }}
      ></textarea>
      ${tagInput({
        tags: page.tags,
        suggestions: directory.tags(),
        onChange: (tags) => {
          current.edit({ tags });
        },
      })}
      ${projectSelect(page.projectId, store.get().projects, (projectId) => {
        current.edit({ projectId });
      })}
      ${editorToolbar(tiptap, {
        editLink: run(() => editLink(tiptap)),
        pickFiles: () => {
          root.querySelector<HTMLInputElement>("input[type=file]")?.click();
        },
        pickPage: run(() => linkPage(tiptap, directory, id)),
      })}
      <div class="editor-area">
        ${host}
        ${
          isActive
            ? bubbleMenu(tiptap, host, {
                editLink: run(() => editLink(tiptap)),
                editAltText: run(() => editAltText(tiptap)),
              })
            : nothing
        }
      </div>
      <input
        type="file"
        multiple
        hidden
        aria-label="File untuk dilampirkan"
        accept=${ACCEPTED_FILES}
        @change=${({ currentTarget }: Event) => {
          const input = currentTarget as HTMLInputElement;
          void view.insertFiles([...(input.files ?? [])]);
          input.value = "";
        }}
      />
      <section class="section" aria-labelledby="note-tasks">
        <h2 id="note-tasks">Tugas terkait</h2>
        ${tasksHost}
      </section>
    `;
  };

  const content = (phase: NotePageState["phase"]): TemplateResult => {
    if (phase !== "loading" && phase !== "ready") {
      const [heading, message] = PROBLEMS[phase];
      return html`
        <header class="page-header">
          <h1 tabindex="-1">${heading}</h1>
          <p>${message}</p>
        </header>
        <p><a href="#/notes">Buka semua catatan</a></p>
      `;
    }
    return html`
      <h1 class="visually-hidden" tabindex="-1">
        ${session ? titleOf(session.state.page) : "Memuat catatan"}
      </h1>
      ${
        session && editor && editorModule
          ? readyTemplate(session, editor, editorModule)
          : nothing
      }
    `;
  };

  const unmount = mountView(
    root,
    store,
    ({ phase }) => html`<div class="page note-page">${content(phase)}</div>`,
  );
  const stopLoadingProjects = keepLoaded(
    events,
    ["project.saved", "project.deleted"],
    async () => {
      store.set({ projects: await taskUi.links.projects() });
    },
    onError,
  );
  startLoading();

  return () => {
    isUnmounted = true;
    stopWaiting?.();
    unsubscribeSession?.();
    stopLoadingProjects();
    unmountTasks?.();
    directory.dispose();
    editor?.destroy();
    if (session) sessions.close(session);
    unmount();
  };
}
