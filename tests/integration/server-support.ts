import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import type { ID } from "@/core/types";
import {
  DEVICE_HEADER,
  PROTOCOL_HEADER,
  SYNC_PROTOCOL,
  type PullReply,
  type PushChange,
  type PushReply,
} from "@/modules/sync/model/protocol";
import { AttachmentFiles } from "../../server/src/attachment-files";
import { Auth, PASSWORD_KEY } from "../../server/src/auth";
import { Backups } from "../../server/src/backups";
import { createHttpServer, SESSION_COOKIE } from "../../server/src/http-server";
import { LiveUpdates } from "../../server/src/live-updates";
import { StaticFiles } from "../../server/src/static-files";
import { SyncDatabase } from "../../server/src/sync-database";

export const PASSWORD = "kata sandi uji";
const APP = join(import.meta.dirname, "fixtures/server-app");

type Cleanup = () => Promise<void>;

const cleanups: Cleanup[] = [];
const cleanUpAfterTest = (cleanup: Cleanup): void => {
  cleanups.push(cleanup);
};
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

export async function temporaryFolder(onCleanup = cleanUpAfterTest): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pw-server-"));
  onCleanup(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

let passwordHash: string | undefined;

export type TestServer = Awaited<ReturnType<typeof startServer>>;

/** Server sungguhan di port acak, dengan data di folder sementara. */
export async function startServer({
  folder,
  clock = Date.now,
  port = 0,
  onCleanup = cleanUpAfterTest,
}: {
  folder?: string;
  clock?: () => number;
  port?: number;
  /** Untuk test yang berjalan bersamaan, yang membersihkan miliknya sendiri. */
  onCleanup?: (cleanup: Cleanup) => void;
} = {}) {
  const data = folder ?? (await temporaryFolder(onCleanup));
  const database = new SyncDatabase(join(data, "workspace.sqlite"), clock);
  const files = new AttachmentFiles(join(data, "attachments"));
  await files.prepare();
  const backups = new Backups({
    folder: join(data, "backups"),
    database,
    files,
    appVersion: "1.0.0",
    clock,
  });
  const auth = new Auth(database, clock);
  if (!auth.hasPassword) {
    // Hash-nya sengaja lambat dihitung, jadi cukup sekali untuk semua test.
    if (passwordHash) database.setMeta(PASSWORD_KEY, passwordHash);
    else await auth.setPassword(PASSWORD);
    passwordHash = database.getMeta(PASSWORD_KEY);
  }
  const updates = new LiveUpdates();
  const messages: string[] = [];
  const server = createHttpServer({
    database,
    files,
    backups,
    auth,
    updates,
    app: await StaticFiles.load(APP),
    log: (message) => messages.push(message),
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;

  let isClosed = false;
  const close = async () => {
    if (isClosed) return;
    isClosed = true;
    updates.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    database.close();
  };
  onCleanup(close);
  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    data,
    database,
    files,
    backups,
    auth,
    messages,
    close,
  };
}

/** Pemanggil API paling sederhana: menyimpan cookie dan mengirim header perangkatnya. */
export class TestClient {
  readonly device: ID = crypto.randomUUID();
  readonly #url: string;
  cookie = "";

  constructor(server: { url: string }) {
    this.#url = server.url;
  }

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(this.#url + path, {
      ...init,
      headers: {
        [PROTOCOL_HEADER]: String(SYNC_PROTOCOL),
        [DEVICE_HEADER]: this.device,
        ...(this.cookie && { cookie: this.cookie }),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (cookie !== undefined) this.cookie = cookie;
    return response;
  }

  post(path: string, body: unknown): Promise<Response> {
    return this.fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  signIn(password = PASSWORD): Promise<Response> {
    return this.post("/api/session", { password });
  }

  async pull(since = 0): Promise<PullReply> {
    const response = await this.fetch(`/api/changes?since=${since}`);
    return (await response.json()) as PullReply;
  }

  async push(changes: PushChange[], isAtomic = false): Promise<PushReply> {
    const response = await this.post("/api/changes", { changes, isAtomic });
    return (await response.json()) as PushReply;
  }
}

/** Cookie sesi baru, tanpa menunggu hash kata sandi dihitung. */
export function newSession({ database }: Pick<TestServer, "database">): string {
  const token = crypto.randomUUID();
  database.addSession(token);
  return `${SESSION_COOKIE}=${token}`;
}

export function signedIn(server: Pick<TestServer, "url" | "database">): TestClient {
  const client = new TestClient(server);
  client.cookie = newSession(server);
  return client;
}
