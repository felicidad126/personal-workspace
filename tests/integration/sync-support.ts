import { afterEach } from "vitest";
import { createDataServices } from "@/app/data-services";
import { createEventBus, type DomainEvent } from "@/core/events";
import { SyncApi, type Fetch } from "@/infrastructure/sync/sync-api";
import { WorkspaceSync } from "@/infrastructure/sync/workspace-sync";
import type { RichTextNode } from "@/modules/notes/model/rich-text";
import { newSession, type TestServer } from "./server-support";
import { openTestDatabase } from "./support";

const open: WorkspaceSync[] = [];
afterEach(() => {
  for (const sync of open.splice(0)) sync.close();
});

interface Network {
  cookie: string;
  isOnline: boolean;
  /** Yang dikirim sampai di server, tetapi jawabannya tidak pernah diterima. */
  losesReplies: boolean;
  requests: string[];
  forgetSession: () => void;
  fetch: Fetch;
}

/** `fetch` dengan cookie seperti browser, yang sambungannya dapat diputus. */
export function createNetwork(): Network {
  const network: Network = {
    cookie: "",
    isOnline: true,
    losesReplies: false,
    requests: [],
    forgetSession: () => {
      network.cookie = "";
    },
    fetch: async (url, init) => {
      const { pathname } = new URL(url);
      network.requests.push(`${init.method ?? "GET"} ${pathname}`);
      if (!network.isOnline) throw new TypeError("Tidak ada sambungan");
      const headers = {
        ...(init.headers as Record<string, string>),
        cookie: network.cookie,
      };
      const response = await fetch(url, { ...init, headers });
      const received = response.headers.get("set-cookie")?.split(";")[0];
      if (received !== undefined) network.cookie = received;
      if (network.losesReplies && init.method !== undefined && init.method !== "GET") {
        throw new TypeError("Sambungan putus");
      }
      return response;
    },
  };
  return network;
}

export type Device = Awaited<ReturnType<typeof openDevice>>;

/** Satu perangkat: database, service aplikasi, dan sinkronisasinya sendiri. */
export async function openDevice(
  server: TestServer,
  {
    name = `device-${crypto.randomUUID()}`,
    join = true,
    network = createNetwork(),
  }: { name?: string; join?: boolean; network?: ReturnType<typeof createNetwork> } = {},
) {
  const errors: unknown[] = [];
  const onError = (error: unknown) => errors.push(error);
  const db = await openTestDatabase({ name });
  const sync = await WorkspaceSync.open({
    db,
    api: new SyncApi(server.url, network.fetch),
    stateName: `${name}-sync`,
    onError,
  });
  open.push(sync);
  const bus = createEventBus<DomainEvent>(onError);
  const received: string[] = [];
  const copies: string[] = [];
  const services = await createDataServices(sync.db, bus, onError, {
    attachmentStore: sync.attachments,
  });
  sync.connect({
    onEvent: (event) => {
      received.push(event.type);
      bus.publish(event);
    },
    onCopies: (titles) => copies.push(...titles),
  });
  if (join) {
    network.cookie = newSession(server);
    await sync.join(() => undefined);
    await sync.syncNow();
  }
  return { ...services, db, sync, bus, network, errors, received, copies, name };
}

export async function syncAll(...devices: Device[]): Promise<void> {
  // Dua putaran: perangkat pertama perlu menerima yang dikirim perangkat terakhir.
  for (const { sync } of [...devices, ...devices]) await sync.syncNow();
}

export const paragraphs = (...texts: string[]): RichTextNode => ({
  type: "doc",
  content: texts.map((text) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  })),
});
