import { SyncError } from "@/core/errors";
import type { ID } from "@/core/types";
import {
  DEVICE_HEADER,
  PROTOCOL_HEADER,
  pullReplySchema,
  pushReplySchema,
  sessionReplySchema,
  SYNC_PROTOCOL,
  type PullReply,
  type PushReply,
  type PushRequest,
} from "@/modules/sync/model/protocol";

const REQUEST_TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 10 * 60_000;

/** Yang dikembalikan proxy, misalnya Tailscale, saat server di belakangnya mati. */
const GATEWAY_ERRORS = new Set([502, 503, 504]);

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface Reader<T> {
  parse: (value: unknown) => T;
}

/** Permintaan ke `server/`. Setiap kegagalan dilempar sebagai `SyncError`. */
export class SyncApi {
  readonly #origin: string;
  readonly #fetch: Fetch;

  constructor(origin: string, fetch: Fetch = globalThis.fetch.bind(globalThis)) {
    this.#origin = origin;
    this.#fetch = fetch;
  }

  async isSignedIn(): Promise<boolean> {
    return (await this.#read(sessionReplySchema, "/api/session")).isSignedIn;
  }

  async signIn(password: string): Promise<void> {
    await this.#send("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
  }

  async signOut(): Promise<void> {
    await this.#send("/api/session", { method: "DELETE" });
  }

  pull(since: number, device: ID): Promise<PullReply> {
    const headers = { [DEVICE_HEADER]: device };
    return this.#read(pullReplySchema, `/api/changes?since=${since}`, { headers });
  }

  push(request: PushRequest, device: ID): Promise<PushReply> {
    return this.#read(pushReplySchema, "/api/changes", {
      method: "POST",
      headers: { "content-type": "application/json", [DEVICE_HEADER]: device },
      body: JSON.stringify(request),
    });
  }

  async listFiles(): Promise<Set<ID>> {
    const response = await this.#send("/api/attachments");
    return new Set((await readBody(() => response.json())) as ID[]);
  }

  /** `undefined` bila server tidak memilikinya. */
  async downloadFile(id: ID): Promise<Blob | undefined> {
    const response = await this.#send(`/api/attachments/${id}`, {}, FILE_TIMEOUT_MS);
    return response.status === 404 ? undefined : readBody(() => response.blob());
  }

  async uploadFile(id: ID, content: Blob): Promise<void> {
    const init = { method: "PUT", body: content };
    await this.#send(`/api/attachments/${id}`, init, FILE_TIMEOUT_MS);
  }

  /** Semua data di server sebagai file backup. */
  async downloadBackup(): Promise<Blob> {
    const response = await this.#send("/api/backup", {}, FILE_TIMEOUT_MS);
    return readBody(() => response.blob());
  }

  /** Memanggil `onChange` dengan `seq` terbaru setiap kali perangkat lain mengubah data. */
  listen(device: ID, onChange: (seq: number) => void): EventSource {
    const source = new EventSource(`${this.#origin}/api/events?device=${device}`);
    source.addEventListener("message", ({ data }) => {
      onChange(Number(data));
    });
    return source;
  }

  async #read<T>(schema: Reader<T>, path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.#send(path, init);
    const body: unknown = await readBody(() => response.json());
    try {
      return schema.parse(body);
    } catch (error) {
      throw new SyncError("failed", `Jawaban ${path} tidak dikenal`, { cause: error });
    }
  }

  async #send(
    path: string,
    init: RequestInit = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(this.#origin + path, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          [PROTOCOL_HEADER]: String(SYNC_PROTOCOL),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw unreachable(error);
    }
    const isMissingFile = response.status === 404 && path.startsWith("/api/attachments/");
    if (response.ok || isMissingFile) return response;
    throw problemOf(response, path);
  }
}

const unreachable = (cause: unknown): SyncError =>
  new SyncError("offline", "Server tidak dapat dihubungi", { cause });

/** Sambungan juga bisa putus di tengah isi jawaban. */
async function readBody<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw error instanceof SyntaxError
      ? new SyncError("failed", "Jawaban server bukan JSON", { cause: error })
      : unreachable(error);
  }
}

function problemOf({ status }: Response, path: string): SyncError {
  const message = `${path} dijawab ${status}`;
  if (GATEWAY_ERRORS.has(status)) return new SyncError("offline", message);
  switch (status) {
    case 401:
      return new SyncError("signed-out", message);
    case 403:
      return new SyncError(
        path === "/api/session" ? "wrong-password" : "failed",
        message,
      );
    case 426:
      return new SyncError("outdated", message);
    case 429:
      return new SyncError("too-many-attempts", message);
    default:
      return new SyncError("failed", message);
  }
}
