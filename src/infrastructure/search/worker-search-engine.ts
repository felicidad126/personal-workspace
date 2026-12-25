import type { ID } from "@/core/types";
import type {
  SearchDocument,
  SearchEngine,
  SearchQuery,
  SearchResult,
} from "@/modules/search/model/search-document";
import type { SearchCommand, SearchReply, SearchRequest } from "./search-protocol";

interface PendingRequest {
  resolve: (result: SearchResult | undefined) => void;
  reject: (error: Error) => void;
}

/** Bagian `Worker` yang dipakai, agar dapat diganti saat test. */
export type SearchWorker = Pick<Worker, "postMessage" | "addEventListener">;

const startWorker = (): SearchWorker =>
  new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" });

/** Menjalankan index di Web Worker, sehingga UI tidak menunggu pengindeksan. */
export class WorkerSearchEngine implements SearchEngine {
  readonly #worker: SearchWorker;
  readonly #pending = new Map<number, PendingRequest>();
  #lastRequestId = 0;
  #failure: Error | undefined;

  constructor(worker: SearchWorker = startWorker()) {
    this.#worker = worker;
    worker.addEventListener("message", ({ data }: MessageEvent<SearchReply>) => {
      const request = this.#pending.get(data.requestId);
      this.#pending.delete(data.requestId);
      if ("error" in data) request?.reject(new Error(data.error));
      else request?.resolve(data.result);
    });
    // Worker yang gagal dimuat tidak pernah menjawab.
    worker.addEventListener("error", ({ message }) => {
      this.#failure = new Error(`Worker pencarian berhenti: ${message}`);
      for (const { reject } of this.#pending.values()) reject(this.#failure);
      this.#pending.clear();
    });
  }

  async rebuild(): Promise<void> {
    await this.#send({ type: "rebuild" });
  }

  async upsert(documents: readonly SearchDocument[]): Promise<void> {
    await this.#send({ type: "upsert", documents });
  }

  async remove(id: ID): Promise<void> {
    await this.#send({ type: "remove", id });
  }

  async query(query: SearchQuery): Promise<SearchResult> {
    const result = await this.#send({ type: "query", query });
    if (!result) throw new Error("Worker pencarian tidak mengembalikan hasil");
    return result;
  }

  #send(command: SearchCommand): Promise<SearchResult | undefined> {
    if (this.#failure) return Promise.reject(this.#failure);
    const requestId = ++this.#lastRequestId;
    return new Promise((resolve, reject) => {
      this.#pending.set(requestId, { resolve, reject });
      this.#worker.postMessage({ requestId, command } satisfies SearchRequest);
    });
  }
}
