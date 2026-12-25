import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Site {
  /** Alamat aplikasi, di dalam subfolder seperti pada static hosting bersama. */
  url: string;
  /** Merilis versi berikutnya: isi halamannya berbeda, jadi service worker-nya juga. */
  release(): void;
  /** Mematikan server. Yang masih dapat dibuka setelah ini pasti berasal dari cache. */
  close(): Promise<void>;
}

const FOLDER = "/ruang-kerja/";

/**
 * Menyajikan hasil build dari `origin` di alamat tersendiri, sehingga setiap test memiliki
 * service worker dan database yang terpisah.
 */
export async function startSite(origin: string): Promise<Site> {
  let version = 1;

  const load = async (path: string) => {
    const response = await fetch(new URL(path, origin));
    const type = response.headers.get("content-type") ?? "";
    const body = Buffer.from(await response.arrayBuffer());
    if (path === "" || path === "index.html") {
      const page = body.toString().replace("<head>", `<head data-version="${version}">`);
      return { type, body: page };
    }
    if (path === "sw.js") {
      const pattern = /(url:"index\.html",revision:")[^"]+/;
      const worker = body.toString();
      if (!pattern.test(worker)) throw new Error("index.html tidak ada di precache");
      return { type, body: worker.replace(pattern, `$1versi-${version}`) };
    }
    return { type, body };
  };

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", origin);
    if (!pathname.startsWith(FOLDER)) {
      response.writeHead(404).end();
      return;
    }
    load(pathname.slice(FOLDER.length)).then(
      ({ type, body }) => {
        response.writeHead(200, { "content-type": type }).end(body);
      },
      () => {
        response.writeHead(500).end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));

  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}${FOLDER}`,
    release() {
      version += 1;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
