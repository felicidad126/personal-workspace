import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, open, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { CliError } from "../errors";
import { exists } from "../files";
import { CdpConnection } from "./cdp";

const START_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;

const MAC_BROWSERS = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"].map(
  (name) => `Applications/${name}.app/Contents/MacOS/${name}`,
);
const WINDOWS_BROWSERS = [
  "Google\\Chrome\\Application\\chrome.exe",
  "Microsoft\\Edge\\Application\\msedge.exe",
];
/** Chrome tanpa jendela hanya membuka aplikasi, tidak perlu memperbarui dirinya. */
const BACKGROUND_FLAGS = [
  "--headless=new",
  "--disable-background-networking",
  "--disable-component-update",
];
const LINUX_BROWSERS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
  "brave-browser",
];

function browserPaths(): string[] {
  const { env, platform } = process;
  if (platform === "darwin") {
    return ["/", homedir()].flatMap((root) =>
      MAC_BROWSERS.map((path) => join(root, path)),
    );
  }
  if (platform === "win32") {
    return [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].flatMap(
      (root) => (root ? WINDOWS_BROWSERS.map((path) => join(root, path)) : []),
    );
  }
  return (env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .flatMap((folder) => LINUX_BROWSERS.map((name) => join(folder, name)));
}

async function findBrowser(): Promise<string> {
  const chosen = process.env.CHROME_PATH;
  for (const path of chosen ? [chosen] : browserPaths()) {
    if (await exists(path)) return path;
  }
  throw new CliError(
    "browser",
    chosen
      ? `CHROME_PATH menunjuk ke ${chosen}, yang tidak ada.`
      : "Chrome tidak ditemukan. Pasang Chrome atau Edge, atau isi CHROME_PATH dengan letaknya.",
  );
}

/**
 * Chrome dengan folder profil sendiri. Chrome menolak jalur debugging pada profil
 * sehari-hari, dan pemisahan ini juga membuat CLI tidak pernah menyentuh situs lain.
 */
export class Chrome {
  readonly connection: CdpConnection;
  /** Hanya ada bila Chrome dijalankan tanpa jendela oleh proses ini. */
  readonly #background: ChildProcess | undefined;

  private constructor(connection: CdpConnection, background?: ChildProcess) {
    this.connection = connection;
    this.#background = background;
  }

  /** Chrome yang sedang berjalan dengan profil ini. */
  static async attach(profile: string): Promise<Chrome | undefined> {
    const address = await readAddress(profile);
    const connection = address && (await CdpConnection.connect(address));
    return connection ? new Chrome(connection) : undefined;
  }

  /** Dengan `windowUrl`, Chrome tampil dan tetap terbuka setelah CLI selesai. */
  static async launch(profile: string, windowUrl?: string): Promise<Chrome> {
    const path = await findBrowser();
    await mkdir(profile, { recursive: true, mode: 0o700 });
    // Sisa dari Chrome sebelumnya akan dikira alamat yang baru.
    await rm(portFileOf(profile), { force: true });

    // Ke file, bukan pipa: Chrome yang tampil tetap menulis setelah CLI selesai.
    const outputPath = join(profile, "cli-output.log");
    const output = await open(outputPath, "w", 0o600);
    const child = spawn(
      path,
      [
        `--user-data-dir=${profile}`,
        "--remote-debugging-port=0",
        "--no-first-run",
        "--no-default-browser-check",
        ...(process.env.CHROME_FLAGS ?? "").split(" ").filter(Boolean),
        ...(windowUrl ? [`--app=${windowUrl}`] : [...BACKGROUND_FLAGS, "about:blank"]),
      ],
      {
        stdio: ["ignore", output.fd, output.fd],
        detached: windowUrl !== undefined,
      },
    );
    // Dipasang sebelum `await` berikutnya, agar Chrome yang langsung berhenti tetap terdeteksi.
    let failure: string | undefined;
    child.once("error", (error) => {
      failure = error.message;
    });
    child.once("exit", (code) => {
      failure ??= `berhenti dengan kode ${code ?? "tidak dikenal"}`;
    });
    await output.close();

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (failure === undefined && Date.now() < deadline) {
      const chrome = await Chrome.attach(profile);
      if (chrome) {
        if (!windowUrl) return new Chrome(chrome.connection, child);
        child.unref();
        return chrome;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    child.kill();
    const printed = await readFile(outputPath, "utf8").catch(() => "");
    throw new CliError(
      "browser",
      explainPrinted(printed) ??
        (child.exitCode === 0
          ? "Jendela Personal Workspace milik CLI sudah terbuka, tetapi tidak dapat dihubungi. Tutup jendela itu, lalu coba lagi."
          : `${path} tidak dapat dibuka (${failure ?? "tidak menjawab"}). Keluarannya ada di ${outputPath}.`),
    );
  }

  get isVisible(): boolean {
    return this.#background === undefined;
  }

  /** Menutup sambungan. Chrome tanpa jendela ikut ditutup, yang tampil dibiarkan. */
  async release(): Promise<void> {
    if (this.#background) await this.quit();
    else await this.connection.close();
  }

  /** Meminta Chrome berhenti sendiri, agar semua data selesai ditulis ke disk. */
  async quit(): Promise<void> {
    const child = this.#background;
    const exited =
      child &&
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill();
          resolve();
        }, EXIT_TIMEOUT_MS);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        if (child.exitCode !== null) {
          clearTimeout(timer);
          resolve();
        }
      });
    await this.connection.send("Browser.close").catch(() => undefined);
    await exited;
    await this.connection.close();
  }
}

/** Penyebab yang disebut Chrome sendiri, dan jalan keluarnya. */
function explainPrinted(output: string): string | undefined {
  const [, library] = /loading shared libraries: ([^:\s]+)/.exec(output) ?? [];
  if (library) {
    return `Chrome tidak dapat berjalan karena pustaka sistem ${library} tidak ada. Pasang Chrome lewat pengelola paket sistem, atau kelola file backup dengan “use <file.zip>”.`;
  }
  if (/Missing X server|platform failed to initialize/i.test(output)) {
    return "Komputer ini tidak memiliki layar untuk menampilkan jendela. Pakai “use --browser” agar aplikasinya dikelola tanpa jendela.";
  }
  if (/Running as root without --no-sandbox/.test(output)) {
    return "Chrome menolak dijalankan sebagai root. Jalankan CLI ini sebagai pengguna biasa.";
  }
  return undefined;
}

const portFileOf = (profile: string): string => join(profile, "DevToolsActivePort");

/** Chrome menulis port dan jalurnya ke file ini setelah siap. */
async function readAddress(profile: string): Promise<string | undefined> {
  const content = await readFile(portFileOf(profile), "utf8").catch(() => "");
  const [port, path] = content.split("\n");
  return port && path ? `ws://127.0.0.1:${port}${path}` : undefined;
}
