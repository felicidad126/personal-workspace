import type { ID } from "@/core/types";
import { DashboardService, mountDashboardPage } from "@/modules/dashboard";
import {
  mountDatabasePage,
  mountDatabasesPage,
  type DatabaseUiDeps,
} from "@/modules/databases";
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
import type { BackupUi } from "./backup";
import type { Route } from "./router";
import type { Services } from "./services";
import { applyTheme } from "./theme";
import { APP_VERSION } from "./version";

interface PageContext {
  taskUi: TaskUiDeps;
  backupUi: BackupUi;
  setTitle: (title: string) => void;
  notify: (message: string) => void;
  onError: (error: unknown) => void;
}

const openNote = (id: ID) => {
  location.hash = `#/notes/${id}`;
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
  { taskUi, backupUi, setTitle, notify, onError }: PageContext,
): Route[] {
  const { events, notes, sessions, projects, attachments } = services;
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
      title: "Dashboard",
      mount: (outlet) =>
        mountDashboardPage(outlet, { dashboard, notes, taskUi, events, onError }),
    },
    {
      path: "/notes",
      title: "Notes",
      mount: (outlet) =>
        mountNotesPage(outlet, {
          notes,
          sessions,
          events,
          filter: notesFilter,
          openNote,
          onError,
        }),
    },
    {
      path: "/notes/:id",
      title: "Notes",
      mount: (outlet, { id = "" }) =>
        mountNotePage(outlet, id, {
          notes,
          sessions,
          attachments,
          taskUi,
          events,
          openNote,
          openList: () => {
            location.hash = "#/notes";
          },
          onTitleChange: setTitle,
          notify,
          onError,
        }),
    },
    {
      path: "/tasks",
      title: "Tasks",
      mount: (outlet) => mountTasksPage(outlet, taskUi, taskFilter),
    },
    {
      path: "/projects",
      title: "Projects",
      mount: (outlet) => mountProjectsPage(outlet, projectUi, openProject),
    },
    {
      path: "/projects/:id",
      title: "Projects",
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
      title: "Databases",
      mount: (outlet) => mountDatabasesPage(outlet, databaseUi, openDatabase),
    },
    {
      path: "/databases/:id",
      title: "Databases",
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
      title: "Settings",
      mount: (outlet) =>
        mountSettingsPage(outlet, {
          settings,
          storage,
          attachments,
          backup: services.backup,
          onRestored: backupUi.onRestored,
          onReminderChange: backupUi.refreshReminder,
          app: {
            install: services.install,
            offline: services.serviceWorker,
            appVersion: APP_VERSION,
          },
          onThemeChange: applyTheme,
          onError,
        }),
    },
  ];
}
