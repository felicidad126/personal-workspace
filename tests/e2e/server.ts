import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROGRAM = join(import.meta.dirname, "../../dist-server/main.js");
const ARGS = ["--disable-warning=ExperimentalWarning", PROGRAM];

export const PASSWORD = "kata sandi uji";

/** Program server yang sebenarnya, dengan data di folder sementara. */
export class WorkspaceServer {
  readonly #folder: string;
  #process: ChildProcess | undefined;
  #port = 0;

  private constructor(folder: string) {
    this.#folder = folder;
  }

  static async create(): Promise<WorkspaceServer> {
    const server = new WorkspaceServer(await mkdtemp(join(tmpdir(), "server-")));
    await server.setPassword(PASSWORD);
    await server.start();
    return server;
  }

  get url(): string {
    return `http://localhost:${this.#port}/`;
  }

  /** Mengganti kata sandi seperti di terminal server; semua perangkat ikut keluar. */
  async setPassword(password: string): Promise<void> {
    const child = spawn(process.execPath, [...ARGS, "password", ...this.#data]);
    child.stdin.end(`${password}\n`);
    const [code] = (await once(child, "exit")) as [number];
    if (code !== 0) throw new Error(`Kata sandi gagal dibuat (${code})`);
  }

  /** Alamatnya tetap sama setelah dijalankan ulang. */
  async start(): Promise<void> {
    const args = [...ARGS, "start", ...this.#data, "--port", String(this.#port)];
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] });
    this.#process = child;
    for await (const chunk of child.stdout) {
      const port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(String(chunk))?.[1];
      if (!port) continue;
      this.#port = Number(port);
      return;
    }
    throw new Error("Server berhenti sebelum siap");
  }

  async stop(): Promise<void> {
    const child = this.#process;
    this.#process = undefined;
    if (!child || child.exitCode !== null) return;
    child.kill();
    await once(child, "exit");
  }

  async remove(): Promise<void> {
    await this.stop();
    await rm(this.#folder, { recursive: true, maxRetries: 5 });
  }

  get #data(): string[] {
    return ["--data", this.#folder];
  }
}
