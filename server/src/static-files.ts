import { readdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, relative, sep } from "node:path";
import { gzipSync } from "node:zlib";

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};
const ALREADY_COMPRESSED = new Set([".png", ".woff2"]);

interface StaticFile {
  type: string;
  content: Buffer;
  compressed: Buffer | undefined;
  /** Nama file di `assets` memuat hash isinya. */
  isImmutable: boolean;
}

/**
 * File aplikasi hasil build, dibaca seluruhnya saat server mulai. Hanya jalur yang ada di
 * daftar ini yang dilayani, sehingga tidak ada permintaan yang dapat membaca file lain.
 */
export class StaticFiles {
  readonly #files: ReadonlyMap<string, StaticFile>;

  private constructor(files: ReadonlyMap<string, StaticFile>) {
    this.#files = files;
  }

  static async load(folder: string): Promise<StaticFiles> {
    const files = new Map<string, StaticFile>();
    const entries = await readdir(folder, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const url = `/${relative(folder, path).split(sep).join("/")}`;
      const extension = extname(path);
      const content = await readFile(path);
      files.set(url, {
        type: TYPES[extension] ?? "application/octet-stream",
        content,
        compressed: ALREADY_COMPRESSED.has(extension) ? undefined : gzipSync(content),
        isImmutable: url.startsWith("/assets/"),
      });
    }
    const index = files.get("/index.html");
    if (!index) throw new Error(`index.html tidak ada di ${folder}`);
    files.set("/", index);
    return new StaticFiles(files);
  }

  /** Mengembalikan `false` bila jalurnya tidak dikenal. */
  serve(path: string, request: IncomingMessage, response: ServerResponse): boolean {
    const file = this.#files.get(path);
    if (!file) return false;
    const isCompressed =
      file.compressed !== undefined &&
      /\bgzip\b/.test(request.headers["accept-encoding"] ?? "");
    const body = isCompressed ? file.compressed : file.content;
    response.writeHead(200, {
      "content-type": file.type,
      "content-length": body?.length ?? 0,
      "cache-control": file.isImmutable
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      vary: "accept-encoding",
      ...(isCompressed && { "content-encoding": "gzip" }),
    });
    response.end(request.method === "HEAD" ? undefined : body);
    return true;
  }
}
