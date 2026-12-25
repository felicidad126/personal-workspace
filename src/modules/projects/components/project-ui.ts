import { html, nothing, type TemplateResult } from "lit-html";
import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import type { NoteService, NoteSessions } from "@/modules/notes";
import type { TaskUiDeps } from "@/modules/tasks";
import type { SelectOption } from "@/shared/components/select";
import { formatDate } from "@/shared/format";
import type { Project, ProjectColor, ProjectStatus } from "../model/project";
import type { ProjectService } from "../services/project-service";

export interface ProjectUiDeps {
  projects: ProjectService;
  notes: NoteService;
  sessions: NoteSessions;
  taskUi: TaskUiDeps;
  events: EventBus<DomainEvent>;
  openNote: (id: ID) => void;
  onError: (error: unknown) => void;
}

export const STATUSES: readonly SelectOption<ProjectStatus>[] = [
  { value: "active", label: "Aktif" },
  { value: "on_hold", label: "Ditunda" },
  { value: "completed", label: "Selesai" },
];

export const COLORS: readonly SelectOption<ProjectColor>[] = [
  { value: "red", label: "Merah" },
  { value: "orange", label: "Jingga" },
  { value: "yellow", label: "Kuning" },
  { value: "green", label: "Hijau" },
  { value: "blue", label: "Biru" },
  { value: "purple", label: "Ungu" },
];

/** Penanda warna. Hanya hiasan, karena nama project selalu ada di sebelahnya. */
export const colorDot = (color: string | undefined): TemplateResult => html`
  <span class="color-dot" data-color=${color ?? nothing}></span>
`;

/** Status dan tanggal, misalnya "Aktif", "Mulai 1 Jan 2027", "Terlambat, tenggat kemarin". */
export const projectFacts = (
  { status, startDate, dueDate }: Pick<Project, "status" | "startDate" | "dueDate">,
  today: number,
): TemplateResult => {
  const overdue = status !== "completed" && dueDate !== undefined && dueDate < today;
  return html`
    <span>${STATUSES.find(({ value }) => value === status)?.label}</span>
    ${
      startDate === undefined
        ? nothing
        : html`<span>Mulai ${formatDate(startDate, today)}</span>`
    }
    ${
      dueDate === undefined
        ? nothing
        : html`
            <span ?data-overdue=${overdue}>
              ${overdue ? "Terlambat, tenggat" : "Tenggat"} ${formatDate(dueDate, today)}
            </span>
          `
    }
  `;
};
