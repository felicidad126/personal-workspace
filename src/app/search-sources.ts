import type { BaseEntity, EntityRepository } from "@/core/types";
import type { Page } from "@/modules/notes/model/page";
import { plainTextOf } from "@/modules/notes";
import type { Project } from "@/modules/projects/model/project";
import type { SearchSource } from "@/modules/search";
import type { SearchDocument } from "@/modules/search/model/search-document";
import type { Task } from "@/modules/tasks/model/task";

/** Catatan bisa panjang; potongan kecil menjaga UI tetap bebas saat teksnya diambil. */
const PAGES_PER_BATCH = 50;
const RECORDS_PER_BATCH = 250;

interface SearchRecords {
  pages: EntityRepository<Page>;
  tasks: EntityRepository<Task>;
  projects: EntityRepository<Project>;
}

/** Cara setiap modul muncul di pencarian. */
export const createSearchSources = ({
  pages,
  tasks,
  projects,
}: SearchRecords): SearchSource[] => [
  {
    ...readFrom(pages, PAGES_PER_BATCH, documentOfPage),
    savedEvent: "page.saved",
    deletedEvent: "page.deleted",
  },
  {
    ...readFrom(tasks, RECORDS_PER_BATCH, documentOfTask),
    savedEvent: "task.saved",
    deletedEvent: "task.deleted",
  },
  {
    ...readFrom(projects, RECORDS_PER_BATCH, documentOfProject),
    savedEvent: "project.saved",
    deletedEvent: "project.deleted",
  },
];

const readFrom = <T extends BaseEntity>(
  repository: Pick<EntityRepository<T>, "get" | "batches">,
  batchSize: number,
  toDocument: (entity: T) => SearchDocument,
): Pick<SearchSource, "get" | "batches"> => ({
  get: async (id) => {
    const entity = await repository.get(id);
    return entity && toDocument(entity);
  },
  batches: async function* () {
    for await (const entities of repository.batches(batchSize)) {
      yield entities.map(toDocument);
    }
  },
});

const documentOfPage = ({
  id,
  title,
  content,
  tags,
  archived,
  updatedAt,
}: Page): SearchDocument => ({
  id,
  type: "note",
  title,
  body: plainTextOf(content),
  tags,
  updatedAt,
  ...(archived && { inactiveLabel: "Diarsipkan" }),
});

const documentOfTask = ({
  id,
  title,
  description = "",
  status,
  updatedAt,
}: Task): SearchDocument => ({
  id,
  type: "task",
  title,
  body: description,
  tags: [],
  updatedAt,
  ...(status === "done" && { inactiveLabel: "Selesai" }),
  ...(status === "cancelled" && { inactiveLabel: "Dibatalkan" }),
});

const documentOfProject = ({
  id,
  name,
  description = "",
  status,
  archived,
  updatedAt,
}: Project): SearchDocument => ({
  id,
  type: "project",
  title: name,
  body: description,
  tags: [],
  updatedAt,
  ...(status === "completed" && { inactiveLabel: "Selesai" }),
  ...(archived && { inactiveLabel: "Diarsipkan" }),
});
