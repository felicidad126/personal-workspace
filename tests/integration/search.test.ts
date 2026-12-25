import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSearchSources } from "@/app/search-sources";
import { createEventBus, type DomainEvent, type EventBus } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import { IdbEntityRepository } from "@/infrastructure/database/repositories/entity-repository";
import { SearchIndex } from "@/infrastructure/search/search-index";
import type {
  SearchDocument,
  SearchEngine,
} from "@/modules/search/model/search-document";
import { SearchService } from "@/modules/search/services/search-service";
import { newPage, newProject, newTask, openTestDatabase } from "./support";

/** Index yang sama dengan di worker, tetapi menjawab langsung. */
class DirectSearchEngine implements SearchEngine {
  readonly index = new SearchIndex();
  readonly batchSizes: number[] = [];

  rebuild = () => {
    this.index.rebuild();
    return Promise.resolve();
  };
  remove = (id: string) => {
    this.index.remove(id);
    return Promise.resolve();
  };
  query = (query: Parameters<SearchEngine["query"]>[0]) =>
    Promise.resolve(this.index.query(query));
  upsert = (documents: readonly SearchDocument[]) => {
    this.batchSizes.push(documents.length);
    for (const document of documents) this.index.upsert(document);
    return Promise.resolve();
  };
}

let db: Database;
let events: EventBus<DomainEvent>;
let engine: DirectSearchEngine;
let search: SearchService;
const onError = vi.fn<(error: unknown) => void>();

const repositories = (database: Database) => {
  const options = { onInvalidRecord: onError };
  return {
    pages: new IdbEntityRepository(database, "pages", options),
    tasks: new IdbEntityRepository(database, "tasks", options),
    projects: new IdbEntityRepository(database, "projects", options),
  };
};
let records: ReturnType<typeof repositories>;

beforeEach(async () => {
  onError.mockReset();
  db = await openTestDatabase();
  records = repositories(db);
  events = createEventBus<DomainEvent>(onError);
  engine = new DirectSearchEngine();
  search = new SearchService({
    engine,
    sources: createSearchSources(records),
    events,
    onError,
  });
});

const ready = () =>
  vi.waitFor(() => {
    expect(search.state.get().isIndexing).toBe(false);
  });
const titlesFor = async (text: string) =>
  (await search.query({ text, limit: 100 })).hits.map(({ title }) => title);

const paragraph = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

describe("batches", () => {
  it("membaca setiap entity tepat satu kali, juga saat jumlahnya pas", async () => {
    const created = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        records.tasks.create(newTask({ title: `Tugas ${index}` })),
      ),
    );
    for (const size of [1, 3, 4, 6, 100]) {
      const ids: string[] = [];
      for await (const batch of records.tasks.batches(size)) {
        expect(batch.length).toBeLessThanOrEqual(size);
        ids.push(...batch.map(({ id }) => id));
      }
      expect(ids.sort()).toEqual(created.map(({ id }) => id).sort());
    }
  });

  it("melaporkan record rusak dan melanjutkan ke potongan berikutnya", async () => {
    const [first] = await Promise.all([
      records.tasks.create({ ...newTask(), id: "00000000-0000-4000-8000-000000000001" }),
      records.tasks.create({ ...newTask(), id: "00000000-0000-4000-8000-000000000002" }),
    ]);
    await db.put("tasks", { ...first, title: 5 } as never);

    const sizes: number[] = [];
    for await (const batch of records.tasks.batches(1)) sizes.push(batch.length);
    expect(sizes).toEqual([0, 1]);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("SearchService", () => {
  it("mengindeks catatan, tugas, dan project yang sudah ada", async () => {
    await records.pages.create(
      newPage({ title: "Dapur", content: paragraph("Pilih keramik"), tags: ["rumah"] }),
    );
    await records.tasks.create(newTask({ title: "Ukur", description: "Lemari keramik" }));
    await records.projects.create(newProject({ name: "Rumah keramik", archived: true }));

    search.start();
    await ready();

    const { hits, counts } = await search.query({ text: "keramik", limit: 10 });
    expect(counts).toEqual({ note: 1, task: 1, project: 1 });
    expect(hits.find(({ type }) => type === "project")).toMatchObject({
      inactiveLabel: "Diarsipkan",
    });
    expect(await titlesFor("rumah")).toEqual(["Rumah keramik", "Dapur"]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("memuat perubahan begitu disimpan", async () => {
    search.start();
    await ready();

    const task = await records.tasks.create(newTask({ title: "Beli semen" }));
    events.publish({ type: "task.saved", id: task.id });
    expect(await titlesFor("semen")).toEqual(["Beli semen"]);

    const { version } = search.state.get();
    await records.tasks.update({ ...task, title: "Beli pasir" });
    events.publish({ type: "task.saved", id: task.id });
    expect(await titlesFor("semen")).toEqual([]);
    expect(await titlesFor("pasir")).toEqual(["Beli pasir"]);
    expect(search.state.get().version).toBe(version + 1);

    await records.tasks.delete(task.id);
    events.publish({ type: "task.deleted", id: task.id });
    expect(await titlesFor("pasir")).toEqual([]);
  });

  it("tidak menghidupkan lagi data yang dihapus sebelum sempat dibaca", async () => {
    search.start();
    await ready();
    const task = await records.tasks.create(newTask({ title: "Sebentar" }));

    events.publish({ type: "task.saved", id: task.id });
    await records.tasks.delete(task.id);
    events.publish({ type: "task.deleted", id: task.id });

    expect(await titlesFor("sebentar")).toEqual([]);
  });

  it("membangun ulang dari nol setelah data dipulihkan", async () => {
    const old = await records.projects.create(newProject({ name: "Lama" }));
    search.start();
    await ready();
    await db.delete("projects", old.id);
    await records.projects.create(newProject({ name: "Pulih" }));

    events.publish({ type: "workspace.restored" });
    events.publish({ type: "workspace.restored" });
    expect(search.state.get().isIndexing).toBe(true);
    await ready();

    expect(await titlesFor("lama")).toEqual([]);
    expect(await titlesFor("pulih")).toEqual(["Pulih"]);
  });

  it("membangun index dalam potongan", async () => {
    for (let index = 0; index < 120; index += 1) {
      await records.pages.create(newPage({ title: `Catatan ${index}` }));
    }
    search.start();
    await ready();

    expect(engine.batchSizes).toEqual([50, 50, 20]);
    expect((await search.query({ text: "catatan", limit: 5 })).counts.note).toBe(120);
  });

  it("melaporkan kegagalan satu kali dan tetap menerima perubahan", async () => {
    search.start();
    await ready();
    const [first, second] = await Promise.all([
      records.tasks.create(newTask({ title: "Satu" })),
      records.tasks.create(newTask({ title: "Dua" })),
    ]);
    const upsert = vi.spyOn(engine, "upsert").mockRejectedValue(new Error("rusak"));
    events.publish({ type: "task.saved", id: first.id });
    events.publish({ type: "task.saved", id: second.id });
    expect(await titlesFor("dua")).toEqual([]);
    expect(onError).toHaveBeenCalledOnce();

    upsert.mockRestore();
    events.publish({ type: "task.saved", id: second.id });
    expect(await titlesFor("dua")).toEqual(["Dua"]);
  });
});
