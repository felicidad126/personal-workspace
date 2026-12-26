import type { Editor } from "@tiptap/core";
import { html, nothing, type TemplateResult } from "lit-html";
import type { DomainEvent, EventBus } from "@/core/events";
import { ValidationError } from "@/core/errors";
import type { ID } from "@/core/types";
import { createStore, toSingleLine } from "@/core/utilities";
import { ACCEPTED_FILES, type AttachmentService } from "@/modules/attachments";
import { mountTaskList, type ProjectOption, type TaskUiDeps } from "@/modules/tasks";
import { moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { focusToolbar } from "@/shared/components/toolbar";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import { titleOf } from "../model/page";
import type { SaveStatus } from "../services/autosave-queue";
import type { NoteService } from "../services/note-service";
import type { NoteSession, NoteSessions } from "../services/note-session";
import type { NoteDirectory } from "../services/note-directory";
import type { BlockHandle, EditorActions, NoteEditor } from "./editor";
import type * as editorModuleType from "./editor";
import type { NoteActions } from "./note-actions";
import { exportNote, type ExportFormat } from "./note-files";
import { noteNotice } from "./note-notice";
import { breadcrumbs, subpages } from "./page-place";
import { projectSelect } from "./project-select";
import { tagInput } from "./tag-input";

export interface NotePageDeps {
  notes: NoteService;
  sessions: NoteSessions;
  attachments: AttachmentService;
  directory: NoteDirectory;
  actions: NoteActions;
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
  const { notes, sessions, attachments, directory, actions } = deps;
  const { taskUi, events, onError } = deps;
  const store = createStore<NotePageState>({ phase: "loading", projects: [] });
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
  let blockHandle: BlockHandle | undefined;
  let editorVersion = -1;
  let unmountTasks: Unmount | undefined;
  let stopWaiting: (() => void) | undefined;

  const redraw = () => {
    store.set({});
  };

  /** Menjalankan `action` pada editor yang sedang terpasang. */
  const onEditor =
    (action: (module: EditorModule, tiptap: Editor) => Promise<unknown>) => () => {
      if (editorModule && editor) action(editorModule, editor.tiptap).catch(onError);
    };
  const editorActions: EditorActions = {
    editLink: onEditor(({ editLink }, tiptap) => editLink(tiptap)),
    pickFiles: () => {
      root.querySelector<HTMLInputElement>("input[type=file]")?.click();
    },
    pickPage: onEditor(({ linkPage }, tiptap) => linkPage(tiptap, directory, id)),
    addPage: onEditor(async ({ insertPageLink }, tiptap) => {
      const projectId = session?.state.page.projectId;
      const created = await notes.create({
        parentId: id,
        ...(projectId && { projectId }),
      });
      insertPageLink(tiptap, created.id);
      deps.openNote(created.id);
    }),
  };

  /** Membuat editor untuk isi sesi saat ini, menggantikan yang lama bila ada. */
  const createEditor = (current: NoteSession) => {
    if (!editorModule) return;
    // Dilepas lebih dulu: penghancurannya bisa memicu penggambaran ulang.
    const previous = editor;
    editor = undefined;
    blockHandle?.destroy();
    blockHandle = undefined;
    previous?.destroy();
    editorVersion = current.state.loadedVersion;
    try {
      editor = new editorModule.NoteEditor({
        host,
        pageId: id,
        content: current.state.page.content,
        attachments,
        directory,
        actions: editorActions,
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
      blockHandle = new editorModule.BlockHandle(editor.tiptap, host, redraw);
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
    const loadingModule = loadEditorModule();
    const opened = await sessions.open(id);
    if (!opened) {
      loadingModule.catch(onError);
      if (isUnmounted) return;
      // Segera, sebelum menunggu yang lain, agar kabar kedatangannya tidak terlewat.
      waitForNote();
      store.set({ phase: "missing" });
      deps.onTitleChange("Catatan tidak ditemukan");
      return;
    }
    const loadedModule = await loadingModule;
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
    { editorToolbar, bubbleMenu, slashMenu, editAltText }: EditorModule,
  ): TemplateResult => {
    const { page, status } = current.state;
    const { tiptap } = view;
    const isActive =
      tiptap.isFocused || host.nextElementSibling?.contains(document.activeElement);
    const notice = noteNotice(current, {
      reload: run(() => current.reload()),
      saveAsCopy: run(async () => {
        deps.openNote((await sessions.saveAsCopy(current)).id);
      }),
      restore: () => {
        actions.update(id, { archived: false });
      },
    });

    return html`
      <div>
        <div class="note-bar">
          ${breadcrumbs(directory, id)}
          <span class="save-status" data-status=${status}>${STATUS_LABELS[status]}</span>
          ${menuButton({
            id: "note-menu",
            className: "icon-button",
            content: html`
              ${moreIcon}<span class="visually-hidden">Tindakan untuk catatan ini</span>
            `,
            items: () => [
              ...actions.placeItems(page),
              ...actions.flagItems(page),
              {
                label: "Ekspor Markdown",
                onSelect: run(() => download(current, "markdown")),
              },
              { label: "Ekspor HTML", onSelect: run(() => download(current, "html")) },
              actions.deleteItem(page, deps.openList),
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
      ${editorToolbar(tiptap, editorActions)}
      <div
        class="editor-area"
        @pointermove=${blockHandle?.onPointerMove}
        @pointerleave=${blockHandle?.onPointerLeave}
      >
        ${host} ${blockHandle?.template() ?? nothing}
        ${tiptap.isFocused ? slashMenu(tiptap, host, editorActions) : nothing}
        ${
          isActive
            ? bubbleMenu(tiptap, host, {
                editLink: editorActions.editLink,
                editAltText: run(() => editAltText(tiptap)),
              })
            : nothing
        }
      </div>
      <p role="status" class="visually-hidden">${view.announcement}</p>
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
      ${subpages(
        directory,
        id,
        page.archived
          ? undefined
          : () => {
              actions.createWithin(id);
            },
      )}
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
  const stopFollowing = directory.subscribe(redraw);
  directory.load().catch(onError);
  startLoading();

  return () => {
    isUnmounted = true;
    stopWaiting?.();
    unsubscribeSession?.();
    stopLoadingProjects();
    unmountTasks?.();
    stopFollowing();
    blockHandle?.destroy();
    editor?.destroy();
    if (session) sessions.close(session);
    unmount();
  };
}
