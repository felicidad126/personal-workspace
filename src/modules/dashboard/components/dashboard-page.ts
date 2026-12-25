import { html, nothing } from "lit-html";
import type { DomainEvent, DomainEventType, EventBus } from "@/core/events";
import { createStore, today } from "@/core/utilities";
import type { NoteService } from "@/modules/notes";
import { createTaskActions, type TaskUiDeps } from "@/modules/tasks";
import { pageHeader } from "@/shared/components/page-header";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import type { DashboardData, DashboardService } from "../services/dashboard-service";
import { dashboardSections, TASK_PREFIX } from "./dashboard-sections";
import { createQuickCapture, type Captured } from "./quick-capture";

export interface DashboardPageDeps {
  dashboard: DashboardService;
  notes: NoteService;
  taskUi: TaskUiDeps;
  events: EventBus<DomainEvent>;
  onError: (error: unknown) => void;
}

interface DashboardState {
  /** `undefined` sampai pemuatan pertama selesai. */
  data: DashboardData | undefined;
  /** Hasil tangkap cepat terakhir. */
  captured: Captured | undefined;
  /** Dibacakan screen reader, karena tugas yang dicentang langsung hilang dari daftar. */
  announcement: string;
}

const EVENTS: readonly DomainEventType[] = [
  "task.saved",
  "task.deleted",
  "project.saved",
  "project.deleted",
  "page.saved",
  "page.deleted",
  "workspace.restored",
];

const DAY_CHECK_INTERVAL_MS = 60_000;

/** Untuk tanggal kalender, yang disimpan sebagai pukul 00.00 UTC. */
const LONG_DATE = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "full",
  timeZone: "UTC",
});

export function mountDashboardPage(root: HTMLElement, deps: DashboardPageDeps): Unmount {
  const { dashboard, notes, taskUi, events, onError } = deps;
  const store = createStore<DashboardState>({
    data: undefined,
    captured: undefined,
    announcement: "",
  });

  const actions = createTaskActions(taskUi, {
    prefix: TASK_PREFIX,
    announce: (announcement) => {
      store.set({ announcement });
    },
    redraw: () => {
      store.set({});
    },
  });
  const quickCapture = createQuickCapture({
    tasks: taskUi.tasks,
    notes,
    onCapture: (captured) => {
      store.set({ captured });
    },
    openTask: actions.openDetail,
    onError,
  });

  const unmount = mountView(
    root,
    store,
    ({ data, captured, announcement }) => html`
      <div class="page dashboard-page">
        ${pageHeader("Dashboard", LONG_DATE.format(data?.today ?? today()))}
        ${quickCapture(captured)} ${data ? dashboardSections(data, actions) : nothing}
        <p role="status" class="visually-hidden">${announcement}</p>
      </div>
    `,
  );

  const startLoading = () =>
    keepLoaded(
      events,
      EVENTS,
      async () => {
        store.set({ data: await dashboard.load(today()) });
      },
      onError,
    );
  let stopLoading = startLoading();
  // Pengelompokan bergantung pada tanggal, dan aplikasi bisa dibiarkan terbuka semalaman.
  const reloadOnNewDay = () => {
    if (store.get().data?.today === today()) return;
    stopLoading();
    stopLoading = startLoading();
  };
  const dayCheck = setInterval(reloadOnNewDay, DAY_CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", reloadOnNewDay);

  /** Yang baru ditangkap bisa dihapus lagi, juga dari tab lain. */
  const forgetDeleted = ({ id }: { id: string }) => {
    if (store.get().captured?.id === id) store.set({ captured: undefined });
  };
  const subscriptions = [
    events.subscribe("task.deleted", forgetDeleted),
    events.subscribe("page.deleted", forgetDeleted),
  ];

  return () => {
    for (const unsubscribe of subscriptions) unsubscribe();
    document.removeEventListener("visibilitychange", reloadOnNewDay);
    clearInterval(dayCheck);
    stopLoading();
    unmount();
  };
}
