import type { ID } from "@/core/types";
import { DashboardService, mountDashboardPage } from "@/modules/dashboard";
import {
  mountDatabasePage,
  mountDatabasesPage,
  type DatabaseUiDeps,
} from "@/modules/databases";
import { openArchive } from "@/infrastructure/backup/archive";
import { createNotesFilter, mountNotePage, mountNotesPage } from "@/modules/notes";
import {
  mountProjectPage,
  mountProjectsPage,
  type ProjectUiDeps,
} from "@/modules/projects";
import { mountSettingsPage } from "@/modules/settings";
import {
  createTaskFilter,
  mountTasksPage,
  openTaskPanel,
  type TaskUiDeps,
} from "@/modules/tasks";
import { mountSearchPage } from "@/modules/search";
import type { Unmount } from "@/shared/view";
import type { NoteActions } from "@/modules/notes";
import type { BackupUi } from "./backup";
import { COMMIT } from "./build";
import type { Route } from "./router";
import type { Services } from "./services";
import { applyTheme } from "./theme";
import { APP_VERSION } from "./version";

interface PageContext {
  taskUi: TaskUiDeps;
  backupUi: BackupUi;
  noteActions: NoteActions;
  setTitle: (title: string) => void;
  notify: (message: string) => void;
  mountSync: ((root: HTMLElement) => Unmount) | undefined;
  onError: (error: unknown) => void;
}

export const openNote = (id: ID): void => {
  location.hash = `#/notes/${id}`;
};
export const openNoteList = (): void => {
  location.hash = "#/notes";
};
const openProject = (id: ID) => {
  location.hash = `#/projects/${id}`;
};
const openDatabase = (id: ID) => {
  location.hash = `#/databases/${id}`;
};

/** Halaman semua modul, beserta sambungan antar modul yang tidak saling mengenal. */
export function createModuleRoutes(
  services: Services,
  {
    taskUi,
    backupUi,
    noteActions: actions,
    setTitle,
    notify,
    mountSync,
    onError,
  }: PageContext,
): Route[] {
  const { events, notes, sessions, directory, projects, attachments } = services;
  const { settings, storage } = services;

  const projectUi: ProjectUiDeps = {
    projects,
    notes,
    sessions,
    taskUi,
    events,
    openNote,
    onError,
  };
  const databaseUi: DatabaseUiDeps = { ...services.databases, events, onError };
  const dashboard = new DashboardService(services);
  const notesFilter = createNotesFilter();
  const taskFilter = createTaskFilter();

  return [
    {
      path: "/",
      title: "Dasbor",
      mount: (outlet) =>
        mountDashboardPage(outlet, { dashboard, notes, taskUi, events, onError }),
    },
    {
      path: "/notes",
      title: "Catatan",
      mount: (outlet) =>
        mountNotesPage(outlet, {
          notes,
          attachments,
          openArchive,
          directory,
          actions,
          events,
          filter: notesFilter,
          openNote,
          notify,
          onError,
        }),
    },
    {
      path: "/notes/:id",
      title: "Catatan",
      mount: (outlet, { id = "" }) =>
        mountNotePage(outlet, id, {
          notes,
          sessions,
          attachments,
          directory,
          actions,
          taskUi,
          events,
          openNote,
          openList: openNoteList,
          onTitleChange: setTitle,
          notify,
          onError,
        }),
    },
    {
      path: "/tasks",
      title: "Tugas",
      mount: (outlet) => mountTasksPage(outlet, taskUi, taskFilter),
    },
    {
      path: "/projects",
      title: "Project",
      mount: (outlet) => mountProjectsPage(outlet, projectUi, openProject),
    },
    {
      path: "/projects/:id",
      title: "Project",
      mount: (outlet, { id = "" }) =>
        mountProjectPage(outlet, id, {
          ...projectUi,
          openList: () => {
            location.hash = "#/projects";
          },
          onTitleChange: setTitle,
        }),
    },
    {
      path: "/databases",
      title: "Database",
      mount: (outlet) => mountDatabasesPage(outlet, databaseUi, openDatabase),
    },
    {
      path: "/databases/:id",
      title: "Database",
      mount: (outlet, { id = "" }) =>
        mountDatabasePage(outlet, id, {
          ...databaseUi,
          openList: () => {
            location.hash = "#/databases";
          },
          onTitleChange: setTitle,
          notify,
        }),
    },
    {
      path: "/search",
      title: "Cari",
      mount: (outlet) =>
        mountSearchPage(outlet, {
          search: services.search,
          openTask: (id) => {
            openTaskPanel(id, taskUi).catch(onError);
          },
          onError,
        }),
    },
    {
      path: "/settings",
      title: "Pengaturan",
      mount: (outlet) =>
        mountSettingsPage(outlet, {
          settings,
          storage,
          attachments,
          backup: services.backup,
          onRestored: backupUi.onRestored,
          onReminderChange: backupUi.refreshReminder,
          ...(mountSync && { mountSync }),
          app: {
            install: services.install,
            offline: services.serviceWorker,
            appVersion: APP_VERSION,
            commit: COMMIT,
          },
          onThemeChange: applyTheme,
          onError,
        }),
    },
  ];
}
