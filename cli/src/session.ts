import { homepage, version } from "../../package.json";
import type { RowChange } from "./engine/write-recorder";
import type { EngineReply, EngineRequest } from "./engine/engine";
import { CliError } from "./errors";
import { exists } from "./files";
import { History } from "./history";
import { connectTo, forgetLogin } from "./server-login";
import {
  CHROME_PROFILE,
  readState,
  selectionSchema,
  withLock,
  writeState,
  type Selection,
} from "./state";
import { BrowserTarget } from "./targets/browser-target";
import { FileTarget } from "./targets/file-target";
import { ServerTarget } from "./targets/server-target";
import type { Target } from "./targets/target";

export { version as CLI_VERSION };

const SELECTION_FILE = "selection.json";

export type Success = Extract<EngineReply, { ok: true }>;

interface SessionDeps {
  notify: (message: string) => void;
  /** `undefined` bila tidak ada orang yang dapat ditanya. */
  askPassword: () => Promise<string | undefined>;
}

/** Menghubungkan perintah dengan workspace yang dipilih, dan mencatat riwayatnya. */
export class Session {
  readonly #notify: (message: string) => void;
  readonly #askPassword: () => Promise<string | undefined>;
  #target: Target | undefined;
  /** Pilihan untuk satu perintah, dari `--file`, `--browser`, atau `--server`. */
  override: Selection | undefined;
  /** Pengguna menyetujui hilangnya data dengan `--yes`. */
  confirmed = false;

  constructor({ notify, askPassword }: SessionDeps) {
    this.#notify = notify;
    this.#askPassword = askPassword;
  }

  async selection(): Promise<Selection | undefined> {
    return this.override ?? (await readState(SELECTION_FILE, selectionSchema));
  }

  async select(selection: Selection): Promise<void> {
    await withLock(() => writeState(SELECTION_FILE, selection));
  }

  /** Alamat aplikasi yang dipilih, atau alamat resminya. */
  async appUrl(): Promise<string> {
    const selection = await this.selection();
    return selection && selection.type !== "file" ? selection.url : homepage;
  }

  /** Masuk ke server, kecuali bila sesi sebelumnya masih berlaku. */
  async signIn(url: string, givenPassword: string | undefined): Promise<void> {
    const api = await connectTo(url);
    if (givenPassword === undefined && (await api.isSignedIn())) return;
    const password = givenPassword ?? (await this.#askPassword());
    if (password === undefined) {
      throw new CliError(
        "server",
        "Kata sandi diperlukan. Jalankan “connect” langsung di terminal, atau pakai --password <file>.",
      );
    }
    await api.signIn(password);
  }

  async signOut(url: string): Promise<void> {
    await this.close();
    const api = await connectTo(url);
    // Sesi yang tidak dipakai berakhir sendiri di server, jadi cukup dilupakan di sini.
    await api.signOut().catch(() => undefined);
    await forgetLogin(url);
  }

  /** Menjalankan perintah data dan mencatat perubahannya agar dapat di-undo. */
  run(command: string, input: Record<string, unknown>, label: string): Promise<Success> {
    return this.#work(async (target, history) => {
      const { confirmed } = this;
      const reply = await execute(target, history, {
        type: "run",
        command,
        input,
        confirmed,
      });
      if (reply.changes.length > 0) await history.record(label, reply.changes);
      return reply;
    });
  }

  /** Mengembalikan perintah terakhir, atau menerapkan lagi yang terakhir dikembalikan. */
  move(from: "undo" | "redo"): Promise<Success & { command: string }> {
    return this.#work(async (target, history) => {
      const entry = (from === "undo" ? history.undoable : history.redoable).at(-1);
      if (!entry) {
        throw new CliError(
          "not_found",
          `Tidak ada perintah yang dapat di-${from} di workspace ini.`,
        );
      }
      const changes = entry.changes as RowChange[];
      const reply = await execute(target, history, { type: "revert", changes });
      await history.move(from, reply.changes);
      return { ...reply, command: entry.command };
    });
  }

  async history(): Promise<History> {
    return History.open((await this.#requireTarget()).key);
  }

  async createFile(path: string): Promise<void> {
    if (await exists(path)) {
      throw new CliError("file", `${path} sudah ada. Pilih nama lain, atau pakai “use”.`);
    }
    await withLock(async () => {
      const history = await History.open(new FileTarget(path, this.#notify).key);
      history.clear();
      history.setDigest(await FileTarget.create(path));
      await history.save();
    });
  }

  createBackup(): Promise<Uint8Array> {
    return this.#work((target) => target.createBackup());
  }

  async showBrowser(url: string): Promise<void> {
    await this.close();
    await withLock(async () => {
      const browser = new BrowserTarget({ url, profile: CHROME_PROFILE });
      try {
        await browser.show();
      } finally {
        await browser.close();
      }
    });
  }

  async hideBrowser(): Promise<boolean> {
    await this.close();
    const browser = new BrowserTarget({ url: homepage, profile: CHROME_PROFILE });
    return withLock(() => browser.hide());
  }

  async close(): Promise<void> {
    const target = this.#target;
    this.#target = undefined;
    await target?.close();
  }

  #work<T>(work: (target: Target, history: History) => Promise<T>): Promise<T> {
    return withLock(async () => {
      const target = await this.#requireTarget();
      try {
        // Dibaca ulang setiap kali, karena CLI lain bisa baru saja mengubahnya.
        return await work(target, await History.open(target.key));
      } catch (error) {
        // Chrome atau tab aplikasinya bisa sudah ditutup pengguna.
        if (error instanceof CliError && error.code === "browser") await this.close();
        throw error;
      }
    });
  }

  async #requireTarget(): Promise<Target> {
    const selection = await this.selection();
    if (!selection) {
      throw new CliError(
        "no_target",
        "Belum ada workspace yang dipilih. Hubungkan ke server dengan “connect”, buka aplikasinya dengan “open”, atau pilih file backup dengan “use <file.zip>”.",
      );
    }
    const target = await this.#targetFor(selection);
    if (this.#target?.key === target.key) return this.#target;
    await this.close();
    return (this.#target = target);
  }

  async #targetFor(selection: Selection): Promise<Target> {
    switch (selection.type) {
      case "file":
        return new FileTarget(selection.path, this.#notify);
      case "browser":
        return new BrowserTarget({ url: selection.url, profile: CHROME_PROFILE });
      case "server":
        return new ServerTarget(selection.url, await connectTo(selection.url));
    }
  }
}

async function execute(
  target: Target,
  history: History,
  request: EngineRequest,
): Promise<Success> {
  const reply = await target.execute(request, history);
  if (reply.ok) return reply;
  const { code, message, details } = reply.failure;
  throw new CliError(code, message, details);
}
