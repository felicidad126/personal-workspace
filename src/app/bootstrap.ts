import { html, render, type TemplateResult } from "lit-html";
import { openDatabase } from "@/infrastructure/database/db";
import { BrowserAppInstaller } from "@/infrastructure/pwa/browser-app-installer";
import { createPageTree, NoteActions } from "@/modules/notes";
import { mountToaster } from "@/shared/components/toaster";
import { describeError } from "@/shared/error-message";
import { createBackupUi } from "./backup";
import { createBanners } from "./banners";
import { internetConnection } from "./connection";
import { createErrorReporter, installGlobalErrorHandlers } from "./error-reporting";
import { trackInputMode } from "./input-mode";
import { createModuleRoutes, openNote, openNoteList } from "./module-routes";
import { installPalette, PALETTE_SHORTCUT } from "./palette";
import { startPwa } from "./pwa";
import { startRouter } from "./router";
import { NOT_FOUND } from "./routes";
import { createServices } from "./services";
import { mountShell } from "./shell";
import { createTaskUi } from "./task-ui";
import { applyTheme, followThemeFromOtherTabs } from "./theme";
import { ignoreStrayFileDrops } from "./file-drops";
import { cleanUpAttachmentsDaily } from "./maintenance";
import { guardUnsavedNotes } from "./unsaved-notes";

const APP_NAME = "Personal Workspace";

const startupPage = (heading: string, message: string): TemplateResult => html`
  <main class="page">
    <header class="page-header">
      <h1>${heading}</h1>
      <p>${message}</p>
    </header>
  </main>
`;

/** Composition root: satu-satunya tempat implementasi konkret dirakit. */
export async function bootstrap(root: HTMLElement): Promise<void> {
  const toaster = mountToaster(document.body);
  const report = createErrorReporter(toaster);
  installGlobalErrorHandlers(report);
  followThemeFromOtherTabs();
  const installer = new BrowserAppInstaller();
  ignoreStrayFileDrops();

  // Hanya terlihat bila pembukaan database lambat atau tertahan; lihat `.startup`.
  render(
    html`<div class="startup">
      ${startupPage(APP_NAME, "Membuka data di perangkat ini…")}
    </div>`,
    root,
  );

  const banners = createBanners();
  const showConnectionLost = () => {
    banners.set("connection", {
      message:
        "Aplikasi ini terputus dari datanya, jadi perubahan baru tidak akan tersimpan.",
      action: {
        label: "Muat ulang",
        run: () => {
          location.reload();
        },
      },
    });
  };

  try {
    const db = await openDatabase({
      onBlocked: () => {
        toaster.show(
          "Tutup tab Personal Workspace lainnya agar pembaruan data dapat dilanjutkan.",
        );
      },
      onConnectionLost: showConnectionLost,
    });
    // Bagian ini hanya ada di aplikasi yang dibangun untuk `server/`.
    const server =
      import.meta.env.MODE === "server"
        ? await (await import("./server")).connectServer(root, db, report)
        : undefined;
    const services = await createServices(server?.db ?? db, installer, report, server);
    const { workspace, settings, metadata, attachments, sessions } = services;
    const taskUi = createTaskUi(services, report);
    const backupUi = createBackupUi(services, banners, toaster.show, report);
    const preferences = await settings.load();
    applyTheme(preferences.theme);

    const noteActions = new NoteActions({
      ...services,
      openNote,
      notify: toaster.show,
      onError: report,
    });
    const pageTree = createPageTree({
      directory: services.directory,
      actions: noteActions,
      expanded: preferences.expandedPages,
      onExpandedChange: (expanded) => {
        settings.set("expandedPages", expanded).catch(report);
      },
      openList: openNoteList,
    });

    trackInputMode();
    const shell = mountShell(root, {
      banners,
      connection: server?.connection ?? internetConnection(services.serviceWorker),
      workspaceName: workspace.name,
      sidebarCollapsed: preferences.sidebarCollapsed,
      onSidebarToggle: (collapsed) => {
        settings.set("sidebarCollapsed", collapsed).catch(report);
      },
      onSearch: installPalette({ ...services, taskUi, onError: report }),
      searchShortcut: PALETTE_SHORTCUT,
      mountPages: pageTree.mount,
    });

    const setTitle = (title: string) => {
      document.title = `${title} · ${APP_NAME}`;
    };

    startRouter({
      outlet: shell.outlet,
      routes: createModuleRoutes(services, {
        taskUi,
        backupUi,
        noteActions,
        setTitle,
        notify: toaster.show,
        mountSync: server?.mountSection,
        onError: report,
      }),
      fallback: NOT_FOUND,
      beforeLeave: guardUnsavedNotes(sessions, toaster),
      onNavigate: (path, title) => {
        setTitle(title);
        shell.setPath(path);
        pageTree.setCurrent(/^\/notes\/(.+)$/.exec(path)?.[1]);
      },
      onError: report,
    });

    // Setelah halaman pertama tampil, agar pembacaan index tidak mendahului datanya.
    services.directory.load().catch(report);
    services.search.start();
    backupUi.start();
    startPwa({ ...services, banners, notify: toaster.show, onError: report });
    const cleanUp = () => {
      cleanUpAttachmentsDaily(attachments, metadata).catch(report);
    };
    if (server) {
      server.start({
        events: services.events,
        banners,
        notify: toaster.show,
        onFirstSync: cleanUp,
      });
    } else cleanUp();
  } catch (error) {
    console.error(error);
    render(startupPage("Data tidak dapat dibuka", describeError(error)), root);
  }
}
