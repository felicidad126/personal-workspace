import type { DomainEvent } from "@/core/events";
import type { StoreName } from "@/core/types";

type RowEvent = Exclude<DomainEvent, { type: "workspace.restored" }>["type"];

const EVENTS: Partial<Record<StoreName, { saved: RowEvent; deleted?: RowEvent }>> = {
  pages: { saved: "page.saved", deleted: "page.deleted" },
  tasks: { saved: "task.saved", deleted: "task.deleted" },
  projects: { saved: "project.saved", deleted: "project.deleted" },
  databases: { saved: "database.saved", deleted: "database.deleted" },
  databaseRecords: { saved: "record.saved", deleted: "record.deleted" },
  databaseViews: { saved: "view.saved" },
};

/** Event yang akan diterbitkan service bila record ini ditulis lewat aplikasi. */
export function eventOf(
  store: StoreName,
  id: string,
  isDeleted: boolean,
): DomainEvent | undefined {
  const type = isDeleted ? EVENTS[store]?.deleted : EVENTS[store]?.saved;
  return type && { type, id };
}
