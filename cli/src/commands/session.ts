import { CliError } from "../errors";
import { exists, fullPath, writeFileSafely } from "../files";
import type { Session } from "../session";
import { HOME, type Selection } from "../state";
import { commandFor, type Commands } from "./definition";

const sessionCommand = commandFor<Session>();

const describeSelection = (selection: Selection) =>
  selection.type === "file"
    ? { type: "file", path: selection.path }
    : { type: "browser", url: selection.url };

/** Perintah tentang CLI itu sendiri: workspace yang dipilih, riwayat, dan backup. */
export const SESSION_COMMANDS: Commands<Session> = {
  status: sessionCommand({
    summary: "Workspace yang sedang dipilih dan riwayat perubahannya",
    async run(session) {
      const selection = await session.selection();
      if (!selection) {
        return {
          workspace: "belum dipilih",
          next: "Jalankan “open” untuk aplikasi di Chrome, atau “use <file.zip>” untuk file backup.",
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

  open: sessionCommand({
    summary: "Membuka aplikasi di jendela Chrome milik CLI, lalu memilihnya",
    async run(session) {
      const url = await session.appUrl();
      await session.showBrowser(url);
      await session.select({ type: "browser", url });
      return { type: "browser", url };
    },
  }),

  close: sessionCommand({
    summary: "Menutup jendela yang dibuka “open”; datanya tetap dapat dikelola",
    run: async (session) => ({ closed: await session.hideBrowser() }),
  }),

  use: sessionCommand({
    summary: "Memilih file backup ZIP; dengan --browser, memilih aplikasi di Chrome",
    args: ["file?"],
    async run(session, { file }) {
      const selection = file
        ? ({ type: "file", path: await fullPath(file) } as const)
        : session.override;
      if (!selection)
        throw new CliError("usage", "Tulis file backupnya, atau --browser.");
      session.override = selection;
      // File yang rusak ditolak sekarang, bukan pada perintah berikutnya.
      const info =
        selection.type === "file" ? (await session.run("info", {}, "info")).data : {};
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
