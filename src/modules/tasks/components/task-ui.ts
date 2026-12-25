import type { DomainEvent, EventBus } from "@/core/events";
import type { ID } from "@/core/types";
import type { SelectOption } from "@/shared/components/select";
import type { TaskPriority, TaskStatus } from "../model/task";
import type { TaskService } from "../services/task-service";

export interface ProjectOption {
  id: ID;
  name: string;
  archived: boolean;
}

/** Data modul lain yang dapat dikaitkan ke task. Disediakan `app`. */
export interface TaskLinks {
  projects: () => Promise<ProjectOption[]>;
  /** `undefined` bila catatannya tidak ada. */
  noteTitle: (id: ID) => Promise<string | undefined>;
  /** Meminta pengguna memilih catatan. */
  pickNote: () => Promise<ID | undefined>;
}

export interface TaskUiDeps {
  tasks: TaskService;
  links: TaskLinks;
  events: EventBus<DomainEvent>;
  onError: (error: unknown) => void;
}

export const STATUSES: readonly SelectOption<TaskStatus>[] = [
  { value: "todo", label: "Akan dikerjakan" },
  { value: "in_progress", label: "Sedang dikerjakan" },
  { value: "done", label: "Selesai" },
  { value: "cancelled", label: "Dibatalkan" },
];

export const PRIORITIES: readonly SelectOption<TaskPriority>[] = [
  { value: "urgent", label: "Mendesak" },
  { value: "high", label: "Tinggi" },
  { value: "medium", label: "Sedang" },
  { value: "low", label: "Rendah" },
];

/** Project yang masih dipakai, ditambah project terpilih walaupun sudah diarsipkan. */
export const projectOptions = (
  projects: readonly ProjectOption[],
  selected: ID | undefined,
): SelectOption<ID>[] =>
  projects
    .filter(({ id, archived }) => !archived || id === selected)
    .map(({ id, name }) => ({ value: id, label: name }));
