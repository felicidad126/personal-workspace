import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { z } from "@/core/validation";
import { idSchema } from "@/core/types";
import { MAX_ATTACHMENT_BYTES } from "@/modules/attachments/model/file-type";
import {
  DEVICE_HEADER,
  PROTOCOL_HEADER,
  pushRequestSchema,
  SYNC_PROTOCOL,
  type PullReply,
  type PushReply,
  type SessionReply,
} from "@/modules/sync/model/protocol";
import type { AttachmentFiles } from "./attachment-files";
import type { Auth } from "./auth";
import type { Backups } from "./backups";
import type { LiveUpdates } from "./live-updates";
import type { StaticFiles } from "./static-files";
import type { SyncDatabase } from "./sync-database";

export const SESSION_COOKIE = "personal-workspace-session";
/** Batas terlama yang diterima browser. Server mengakhiri sesi yang lama tidak dipakai. */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const MAX_JSON_BYTES = 64_000_000;
const MIN_COMPRESSED_LENGTH = 1024;

/** Penghapusan sebanyak ini dalam satu permintaan didahului salinan pengaman. */
const MASS_DELETION = 50;

const compress = promisify(gzip);

export interface ServerDeps {
  database: SyncDatabase;
  files: AttachmentFiles;
  backups: Backups;
  auth: Auth;
  updates: LiveUpdates;
  app: StaticFiles;
  log: (message: string) => void;
}

/** Penolakan yang dijelaskan kepada pemanggil. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string | number> = {},
  ) {
    super(message);
  }
}

interface Exchange {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
}

export function createHttpServer(deps: ServerDeps): Server {
  const { log } = deps;
  const server = createServer((request, response) => {
    handle(deps, request, response).catch((error: unknown) => {
      const isKnown = error instanceof HttpError;
      if (!isKnown && !request.destroyed) {
        log(`Permintaan ${request.method ?? ""} gagal: ${String(error)}`);
      }
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const { status, message, headers } = isKnown
        ? error
        : new HttpError(500, "Server gagal menjalankan permintaan ini");
      // Sisa isian yang tidak dibaca tidak boleh dikira permintaan berikutnya.
      response.writeHead(status, {
        "content-type": "application/json",
        ...(request.complete ? {} : { connection: "close" }),
        ...headers,
      });
      response.end(JSON.stringify({ message }));
    });
  });
  return server;
}

async function handle(
  deps: ServerDeps,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = URL.parse(request.url ?? "/", "http://localhost");
  if (!url) throw new HttpError(400, "Alamat tidak valid");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("content-security-policy", "frame-ancestors 'none'");

  if (url.pathname.startsWith("/api/")) {
    response.setHeader("cache-control", "no-store");
    await handleApi(deps, { request, response, url });
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    throw new HttpError(405, "Hanya untuk dibaca", { allow: "GET, HEAD" });
  }
  if (!deps.app.serve(url.pathname, request, response)) {
    throw new HttpError(404, "Tidak ditemukan");
  }
}

async function handleApi(deps: ServerDeps, exchange: Exchange): Promise<void> {
  const { database, updates, files, backups } = deps;
  const { request, response, url } = exchange;
  const route = `${request.method ?? ""} ${url.pathname}`;
  assertSameSite(request);
  const token = tokenOf(request);
  const isSignedIn = token !== undefined && database.hasSession(token);

  // `EventSource` tidak dapat mengirim header, dan hanya membaca nomor perubahan.
  if (route === "GET /api/events") {
    if (!isSignedIn) throw new HttpError(401, "Belum masuk");
    updates.add({
      response,
      device: url.searchParams.get("device") ?? "",
      isAllowed: () => database.hasSession(token),
    });
    return;
  }

  // Header buatan sendiri tidak dapat dikirim halaman dari situs lain tanpa izin server ini.
  const protocol = request.headers[PROTOCOL_HEADER];
  if (protocol !== String(SYNC_PROTOCOL)) {
    throw new HttpError(426, "Versi aplikasi dan server tidak cocok");
  }

  switch (route) {
    case "GET /api/session":
      return sendJson(exchange, {
        protocol: SYNC_PROTOCOL,
        isSignedIn,
      } satisfies SessionReply);
    case "POST /api/session":
      return signIn(deps, exchange);
  }
  if (!isSignedIn) throw new HttpError(401, "Belum masuk");

  switch (route) {
    case "DELETE /api/session":
      database.deleteSession(token);
      response.writeHead(204, { "set-cookie": cookieOf(request, "", 0) }).end();
      return;
    case "GET /api/changes": {
      const since = Number(url.searchParams.get("since"));
      if (!Number.isSafeInteger(since) || since < 0) {
        throw new HttpError(400, "“since” tidak valid");
      }
      const { lastAt } = backups;
      return sendJson(exchange, {
        ...database.pull(since, deviceOf(request)),
        ...(lastAt !== undefined && { lastBackupAt: lastAt }),
      } satisfies PullReply);
    }
    case "POST /api/changes":
      return push(deps, exchange);
    case "GET /api/backup":
      return backups.withCopy((path) => sendFile(exchange, path));
    case "GET /api/attachments":
      return sendJson(exchange, await files.list());
  }

  const id = /^\/api\/attachments\/([^/]+)$/.exec(url.pathname)?.[1];
  if (id && idSchema.safeParse(id).success) {
    if (request.method === "GET") return sendAttachment(deps, exchange, id);
    if (request.method === "PUT") return receiveAttachment(deps, exchange, id);
  }
  throw new HttpError(404, "Tidak ditemukan");
}

async function signIn({ auth, log }: ServerDeps, exchange: Exchange): Promise<void> {
  const { request, response } = exchange;
  const { password } = await readJson(request, z.object({ password: z.string() }));
  const wait = auth.retryAfterSeconds;
  if (wait > 0) {
    throw new HttpError(429, "Terlalu banyak percobaan", { "retry-after": wait });
  }
  const token = await auth.signIn(password);
  if (!token) {
    log("Percobaan masuk dengan kata sandi yang salah");
    throw new HttpError(403, "Kata sandi salah");
  }
  response
    .writeHead(204, { "set-cookie": cookieOf(request, token, COOKIE_MAX_AGE) })
    .end();
}

async function push(
  { database, backups, updates }: ServerDeps,
  exchange: Exchange,
): Promise<void> {
  const { request } = exchange;
  const body = await readJson(request, pushRequestSchema);
  if (body.changes.filter(({ row }) => row === null).length >= MASS_DELETION) {
    await backups.createSafetyCopy();
  }
  const device = deviceOf(request);
  const before = database.seq;
  const results = database.push(body, device);
  if (database.seq > before) updates.announce(database.seq, device);
  await sendJson(exchange, { serverId: database.serverId, results } satisfies PushReply);
}

async function sendFile({ response }: Exchange, path: string): Promise<void> {
  const { size } = await stat(path);
  response.writeHead(200, {
    "content-type": "application/zip",
    "content-length": size,
    "content-disposition": "attachment",
  });
  await pipeline(createReadStream(path), response);
}

async function sendAttachment(
  { files }: ServerDeps,
  { response }: Exchange,
  id: string,
): Promise<void> {
  const size = await files.sizeOf(id);
  if (size === undefined) throw new HttpError(404, "Lampiran tidak ada");
  // Jenis aslinya sengaja tidak disebut, agar isinya tidak pernah dijalankan browser.
  response.writeHead(200, {
    "content-type": "application/octet-stream",
    "content-length": size,
    "content-disposition": "attachment",
  });
  await pipeline(files.read(id), response);
}

async function receiveAttachment(
  { files }: ServerDeps,
  { request, response }: Exchange,
  id: string,
): Promise<void> {
  const size = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(size)) throw new HttpError(411, "Ukuran tidak disebut");
  if (size > MAX_ATTACHMENT_BYTES) throw new HttpError(413, "Lampiran terlalu besar");
  await files.write(id, request);
  response.writeHead(204).end();
}

async function sendJson({ request, response }: Exchange, value: unknown): Promise<void> {
  const text = JSON.stringify(value);
  const accepts = request.headers["accept-encoding"] ?? "";
  const isCompressed = text.length >= MIN_COMPRESSED_LENGTH && /\bgzip\b/.test(accepts);
  const body = isCompressed ? await compress(text) : Buffer.from(text);
  response.writeHead(200, {
    "content-type": "application/json",
    "content-length": body.length,
    ...(isCompressed && { "content-encoding": "gzip" }),
  });
  response.end(body);
}

async function readJson<T>(request: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new HttpError(415, "Harus berupa JSON");
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_JSON_BYTES) throw new HttpError(413, "Permintaan terlalu besar");
    parts.push(part);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new HttpError(400, "Bukan JSON");
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Isi permintaan tidak dikenal");
  return result.data;
}

/** Lapisan kedua di samping cookie `SameSite=Strict`. */
function assertSameSite({ headers }: IncomingMessage): void {
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") {
    throw new HttpError(403, "Permintaan dari situs lain ditolak");
  }
}

const deviceOf = ({ headers }: IncomingMessage): string => {
  const device = headers[DEVICE_HEADER];
  if (typeof device === "string" && idSchema.safeParse(device).success) return device;
  throw new HttpError(400, "Perangkat tidak dikenal");
};

function tokenOf({ headers }: IncomingMessage): string | undefined {
  for (const part of headers.cookie?.split(";") ?? []) {
    const [name, value] = part.trim().split("=", 2);
    if (name === SESSION_COOKIE && value) return value;
  }
  return undefined;
}

function cookieOf({ headers }: IncomingMessage, token: string, maxAge: number): string {
  // HTTPS berakhir di proxy di depan server ini, misalnya Tailscale.
  const isSecure = headers["x-forwarded-proto"] === "https";
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Strict",
    ...(isSecure ? ["Secure"] : []),
  ].join("; ");
}
