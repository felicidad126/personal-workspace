import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { EngineReply, EngineRequest } from "../engine/engine";
import { CliError, type Failure } from "../errors";
import { Chrome } from "./chrome";
import type { Target } from "./target";

/** Hasil build `engine/browser.ts`, yang berada di samping CLI. */
const ENGINE_FILE = fileURLToPath(new URL("./engine.js", import.meta.url));

const LOAD_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 50;

interface RemoteObject {
  value?: unknown;
  className?: string;
  objectId?: string;
}

interface Evaluation {
  result: RemoteObject;
  exceptionDetails?: { text: string; exception?: { description?: string } };
}

interface BrowserTargetDeps {
  url: string;
  profile: string;
}

/**
 * Mengelola aplikasi di Chrome milik CLI. Perintah dijalankan di dalam halamannya, sehingga
 * yang diubah adalah data aplikasi itu sendiri, dan jendelanya langsung ikut berubah.
 */
export class BrowserTarget implements Target {
  readonly key: string;
  readonly #deps: BrowserTargetDeps;
  #chrome: Chrome | undefined;
  /** Sesi tab aplikasi yang sudah siap dipakai. */
  #page: { sessionId: string; targetId: string; isOwn: boolean } | undefined;

  constructor(deps: BrowserTargetDeps) {
    this.#deps = deps;
    this.key = `browser:${deps.url}`;
  }

  async execute(request: EngineRequest): Promise<EngineReply> {
    const reply = await this.#evaluate(
      `engine.execute(${JSON.stringify(request)})`,
      true,
    );
    return reply.value as EngineReply;
  }

  async createBackup(): Promise<Uint8Array> {
    const { className, objectId } = await this.#evaluate("engine.createBackup()", false);
    const { connection } = await this.#connect();
    const sessionId = this.#page?.sessionId;
    if (className !== "Blob") {
      const { result } = await connection.send<Evaluation>(
        "Runtime.callFunctionOn",
        { objectId, functionDeclaration: "function(){return this}", returnByValue: true },
        sessionId,
      );
      const { code, message, details } = result.value as Failure;
      throw new CliError(code, message, details);
    }

    const { uuid } = await connection.send<{ uuid: string }>(
      "IO.resolveBlob",
      { objectId },
      sessionId,
    );
    const handle = `blob:${uuid}`;
    const parts: Buffer[] = [];
    for (;;) {
      const chunk = await connection.send<{
        data: string;
        eof: boolean;
        base64Encoded?: boolean;
      }>("IO.read", { handle }, sessionId);
      parts.push(Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "latin1"));
      if (chunk.eof) break;
    }
    await connection.send("IO.close", { handle }, sessionId);
    return Buffer.concat(parts);
  }

  /** Menampilkan jendela aplikasi, dan membiarkannya terbuka. */
  async show(): Promise<void> {
    let chrome = await this.#connect({ mayLaunch: false });
    if (chrome && !chrome.isVisible) {
      await this.close();
      chrome = undefined;
    }
    if (!chrome) {
      this.#chrome = await Chrome.launch(this.#deps.profile, this.#deps.url);
      return;
    }
    const page = await this.#findPage(chrome);
    if (page) await chrome.connection.send("Target.activateTarget", { targetId: page });
    else {
      await chrome.connection.send("Target.createTarget", {
        url: this.#deps.url,
        newWindow: true,
      });
    }
  }

  /** Menutup jendela aplikasi. Mengembalikan `false` bila tidak ada yang terbuka. */
  async hide(): Promise<boolean> {
    const chrome = await this.#connect({ mayLaunch: false });
    this.#chrome = this.#page = undefined;
    await chrome?.quit();
    return chrome !== undefined;
  }

  async close(): Promise<void> {
    const [chrome, page] = [this.#chrome, this.#page];
    this.#chrome = this.#page = undefined;
    if (!chrome) return;
    // Tab yang dibuka CLI di jendela pengguna tidak ditinggalkan.
    if (page?.isOwn && chrome.isVisible) {
      await chrome.connection
        .send("Target.closeTarget", { targetId: page.targetId })
        .catch(() => undefined);
    }
    await chrome.release();
  }

  #connect(options: { mayLaunch: false }): Promise<Chrome | undefined>;
  #connect(): Promise<Chrome>;
  async #connect({ mayLaunch = true } = {}): Promise<Chrome | undefined> {
    const { profile } = this.#deps;
    this.#chrome ??= await Chrome.attach(profile);
    if (!this.#chrome && mayLaunch) this.#chrome = await Chrome.launch(profile);
    return this.#chrome;
  }

  async #findPage({ connection }: Chrome): Promise<string | undefined> {
    const { targetInfos } = await connection.send<{
      targetInfos: { targetId: string; type: string; url: string }[];
    }>("Target.getTargets");
    return targetInfos.find(
      ({ type, url }) => type === "page" && url.startsWith(this.#deps.url),
    )?.targetId;
  }

  async #evaluate(expression: string, returnByValue: boolean): Promise<RemoteObject> {
    const chrome = await this.#connect();
    const { sessionId } = (this.#page ??= await this.#openPage(chrome));
    const engine = await readFile(ENGINE_FILE, "utf8");
    const { result, exceptionDetails } = await chrome.connection.send<Evaluation>(
      "Runtime.evaluate",
      {
        // Dibungkus agar tidak meninggalkan apa pun di halaman.
        expression: `(() => {${engine}\nreturn ${expression};})()`,
        awaitPromise: true,
        returnByValue,
      },
      sessionId,
    );
    if (exceptionDetails) {
      throw new CliError(
        "browser",
        `Aplikasi gagal menjalankan perintah: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`,
      );
    }
    return result;
  }

  async #openPage(chrome: Chrome) {
    const { url } = this.#deps;
    const { connection } = chrome;
    const existing = await this.#findPage(chrome);
    const targetId =
      existing ??
      (
        await connection.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
          background: true,
        })
      ).targetId;
    const { sessionId } = await connection.send<{ sessionId: string }>(
      "Target.attachToTarget",
      { targetId, flatten: true },
    );
    const page = { sessionId, targetId, isOwn: existing === undefined };
    if (existing) {
      await this.#waitUntilLoaded(connection, sessionId);
      return page;
    }

    const { errorText } = await connection.send<{ errorText?: string }>(
      "Page.navigate",
      { url },
      sessionId,
    );
    if (errorText) {
      throw new CliError(
        "browser",
        `${url} tidak dapat dibuka (${errorText}). Periksa alamat dan sambungan internetnya.`,
      );
    }
    await this.#waitUntilLoaded(connection, sessionId);
    return page;
  }

  /** Navigasi membuang halaman beserta perintah yang sedang berjalan di dalamnya. */
  async #waitUntilLoaded(
    connection: Chrome["connection"],
    sessionId: string,
  ): Promise<void> {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const { result } = await connection
        .send<Evaluation>(
          "Runtime.evaluate",
          { expression: "[document.readyState, location.href]", returnByValue: true },
          sessionId,
        )
        .catch(() => ({ result: { value: [] } }));
      const [state, href = ""] = result.value as string[];
      if (state === "complete" && href.startsWith(this.#deps.url)) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new CliError("browser", `${this.#deps.url} terlalu lama dibuka. Coba lagi.`);
  }
}
