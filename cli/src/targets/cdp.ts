import { CliError } from "../errors";

interface Pending {
  resolve: (result: never) => void;
  reject: (error: Error) => void;
}

interface Reply {
  id?: number;
  result?: unknown;
  error?: { message: string };
}

const CONNECT_TIMEOUT_MS = 5_000;

/** Sambungan Chrome DevTools Protocol, sebatas yang dibutuhkan CLI ini. */
export class CdpConnection {
  readonly #socket: WebSocket;
  readonly #pending = new Map<number, Pending>();
  readonly #closed: Promise<void>;
  #lastId = 0;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", ({ data }) => {
      const { id = 0, result, error } = JSON.parse(String(data)) as Reply;
      const pending = this.#pending.get(id);
      this.#pending.delete(id);
      if (error) pending?.reject(new CliError("browser", `Chrome: ${error.message}`));
      else pending?.resolve(result as never);
    });
    this.#closed = new Promise((resolve) => {
      socket.addEventListener("close", () => {
        resolve();
      });
    });
    socket.addEventListener("close", () => {
      const error = new CliError(
        "browser",
        "Sambungan ke Chrome terputus. Periksa hasilnya sebelum mengulang perintah.",
      );
      for (const { reject } of this.#pending.values()) reject(error);
      this.#pending.clear();
    });
  }

  /** `undefined` bila tidak ada Chrome yang mendengarkan di alamat itu. */
  static connect(url: string): Promise<CdpConnection | undefined> {
    return new Promise((resolve) => {
      const socket = new WebSocket(url);
      const fail = () => {
        clearTimeout(timer);
        socket.close();
        resolve(undefined);
      };
      const timer = setTimeout(fail, CONNECT_TIMEOUT_MS);
      socket.addEventListener("error", fail, { once: true });
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpConnection(socket));
        },
        { once: true },
      );
    });
  }

  /** `sessionId` mengarahkan perintah ke satu tab. */
  send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new CliError("browser", "Sambungan ke Chrome sudah ditutup."),
      );
    }
    const id = (this.#lastId += 1);
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(
        JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }),
      );
    });
  }

  /** Selesai setelah sambungannya benar-benar tertutup. */
  async close(): Promise<void> {
    this.#socket.close();
    await this.#closed;
  }
}
