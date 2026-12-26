import { CliError } from "../errors";
import { exists, fullPath, writeFileSafely } from "../files";
import { readServerUrl } from "../parse";
import type { Session } from "../session";
import { HOME, type Selection } from "../state";
import { commandFor, type Commands } from "./definition";

const sessionCommand = commandFor<Session>();

const describeSelection = (selection: Selection) =>
  selection.type === "file"
    ? { type: selection.type, path: selection.path }
    : { type: selection.type, url: selection.url };

/** Alamat bawaan `server/` di komputer yang sama. */
const LOCAL_SERVER = "http://127.0.0.1:4173";

/** Perintah tentang CLI itu sendiri: workspace yang dipilih, riwayat, dan backup. */
export const SESSION_COMMANDS: Commands<Session> = {
  status: sessionCommand({
    summary: "Workspace yang sedang dipilih dan riwayat perubahannya",
    async run(session) {
      const selection = await session.selection();
      if (!selection) {
        return {
          workspace: "belum dipilih",
          next: "Jalankan “connect <alamat>” untuk server, “open” untuk aplikasi di Chrome, atau “use <file.zip>” untuk file backup.",
        };
      }
      const { undoable, redoable } = await session.history();
      return {
        ...describeSelection(selection),
        undoable: undoable.length,
        redoable: redoable.length,
        home: HOME,
      };
    },
  }),

  connect: sessionCommand({
    summary: "Masuk ke server Personal Workspace, lalu memilihnya",
    args: ["url?"],
    options: {
      password: {
        type: "file",
        help: "File berisi kata sandi, atau - untuk masukan standar; tanpa ini, ditanyakan",
      },
    },
    async run(session, { url = LOCAL_SERVER, password }) {
      const selection = { type: "server", url: readServerUrl(url) } as const;
      await session.signIn(selection.url, password?.split(/\r?\n/, 1)[0]);
      session.override = selection;
      const { data } = await session.run("info", {}, "info");
      await session.select(selection);
      return { ...describeSelection(selection), ...(data as object) };
    },
  }),

  disconnect: sessionCommand({
    summary: "Keluar dari server yang dipilih; datanya tidak berubah",
    async run(session) {
      const selection = await session.selection();
      if (selection?.type !== "server") {
        throw new CliError("usage", "Yang dipilih bukan server.");
      }
      await session.signOut(selection.url);
      return describeSelection(selection);
    },
  }),

  open: sessionCommand({
    summary: "Membuka aplikasi di jendela Chrome milik CLI, lalu memilihnya",
    async run(session) {
      const selection = await session.selection();
      const url = await session.appUrl();
      await session.showBrowser(url);
      // Jendelanya mengikuti server, jadi perintah berikutnya tetap langsung ke server.
      const isServer = selection?.type === "server";
      const opened = { type: isServer ? "server" : "browser", url } as const;
      await session.select(opened);
      return opened;
    },
  }),

  close: sessionCommand({
    summary: "Menutup jendela yang dibuka “open”; datanya tetap dapat dikelola",
    run: async (session) => ({ closed: await session.hideBrowser() }),
  }),

  use: sessionCommand({
    summary: "Memilih file backup ZIP, atau yang disebut --browser atau --server",
    args: ["file?"],
    async run(session, { file }) {
      const selection = file
        ? ({ type: "file", path: await fullPath(file) } as const)
        : session.override;
      if (!selection)
        throw new CliError("usage", "Tulis file backupnya, --browser, atau --server.");
      session.override = selection;
      // File yang rusak ditolak sekarang, bukan pada perintah berikutnya.
      const info =
        selection.type !== "browser" ? (await session.run("info", {}, "info")).data : {};
      await session.select(selection);
      return { ...describeSelection(selection), ...(info as object) };
    },
  }),

  new: sessionCommand({
    summary: "Membuat file backup berisi workspace kosong, lalu memilihnya",
    args: ["file"],
    async run(session, { file }) {
      const selection = { type: "file", path: await fullPath(file) } as const;
      await session.createFile(selection.path);
      await session.select(selection);
      return describeSelection(selection);
    },
  }),

  backup: sessionCommand({
    summary: "Menyimpan seluruh workspace ke file ZIP yang dapat dipulihkan aplikasi",
    args: ["file"],
    async run(session, { file }) {
      const path = await fullPath(file);
      if (!session.confirmed && (await exists(path))) {
        throw new CliError("confirmation_required", `${path} sudah ada. Timpa?`);
      }
      const content = await session.createBackup();
      await writeFileSafely(path, content);
      return { path, size: content.length };
    },
  }),

  undo: sessionCommand({
    summary: "Mengembalikan perubahan dari perintah terakhir",
    writes: true,
    run: (session) => session.move("undo"),
  }),

  redo: sessionCommand({
    summary: "Menerapkan lagi perintah yang di-undo",
    writes: true,
    run: (session) => session.move("redo"),
  }),

  history: sessionCommand({
    summary: "Perintah yang dapat di-undo, yang terbaru lebih dulu",
    run: async (session) =>
      [...(await session.history()).undoable]
        .reverse()
        .map(({ command, at, changes }) => ({
          at: new Date(at).toISOString(),
          command,
          records: changes.length,
        })),
  }),
};
