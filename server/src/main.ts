import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { version } from "../../package.json";
import { askHidden } from "./ask-hidden";
import { AttachmentFiles } from "./attachment-files";
import { Auth, MIN_PASSWORD_LENGTH } from "./auth";
import { Backups } from "./backups";
import { createHttpServer } from "./http-server";
import { LiveUpdates } from "./live-updates";
import { StaticFiles } from "./static-files";
import { SyncDatabase } from "./sync-database";

const USAGE = `Server Personal Workspace ${version}

Pemakaian:
  npm run server -- [perintah] [opsi]

Perintah:
  start              Menjalankan server (bawaan)
  password           Membuat atau mengganti kata sandi; semua perangkat harus masuk lagi
  backup <file.zip>  Membuat backup sekarang

Opsi:
  --data <folder>    Tempat data (bawaan: ~/personal-workspace-data)
  --port <nomor>     Port (bawaan: 4173)
  --host <alamat>    Alamat yang didengarkan (bawaan: 127.0.0.1, hanya komputer ini)`;

const APP_FOLDER = fileURLToPath(new URL("./app", import.meta.url));

const HOUR_MS = 60 * 60 * 1000;
/** Lampiran yang sudah dihapus disimpan selama ini, untuk berjaga-jaga. */
const DELETED_FILES_KEPT_MS = 30 * 24 * HOUR_MS;

/** Kode keluar untuk kesalahan yang tidak akan hilang dengan menjalankan ulang. */
const EXIT_USAGE = 2;

class UsageError extends Error {}

const log = (message: string): void => {
  console.log(`${new Date().toISOString()} ${message}`);
};

async function openData(folder: string) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const database = new SyncDatabase(join(folder, "workspace.sqlite"));
  const files = new AttachmentFiles(join(folder, "attachments"));
  await files.prepare();
  const backups = new Backups({
    folder: join(folder, "backups"),
    database,
    files,
    appVersion: version,
  });
  return { database, files, backups, auth: new Auth(database) };
}

async function start(folder: string, host: string, port: number): Promise<void> {
  const app = await StaticFiles.load(APP_FOLDER).catch(() => {
    throw new UsageError("Aplikasinya belum dibangun. Jalankan: npm run build:server");
  });
  const { database, files, backups, auth } = await openData(folder);
  if (!auth.hasPassword) {
    database.close();
    throw new UsageError(
      "Belum ada kata sandi. Buat dulu dengan: npm run server -- password",
    );
  }
  await files.removeLeftovers();
  const updates = new LiveUpdates();
  const server = createHttpServer({ database, files, backups, auth, updates, app, log });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(port, host, done);
  });
  const { port: actualPort } = server.address() as AddressInfo;
  log(`Berjalan di http://${host}:${actualPort}, data di ${folder}`);

  const maintain = async () => {
    if (await backups.createDaily()) log("Backup harian dibuat");
    const cutoff = Date.now() - DELETED_FILES_KEPT_MS;
    const count = await files.prune(database.listKeptAttachments(cutoff), cutoff);
    if (count > 0) log(`${count} lampiran yang sudah lama dihapus dibersihkan`);
  };
  const runMaintenance = () => {
    maintain().catch((error: unknown) => {
      log(`Perawatan harian gagal: ${String(error)}`);
    });
  };
  runMaintenance();
  setInterval(runMaintenance, HOUR_MS).unref();

  const stop = () => {
    updates.close();
    server.close(() => {
      database.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => {
      server.closeAllConnections();
    }, 2000).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

async function changePassword(folder: string): Promise<void> {
  const password = await readPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new UsageError(`Kata sandi paling sedikit ${MIN_PASSWORD_LENGTH} karakter.`);
  }
  const { database, auth } = await openData(folder);
  await auth.setPassword(password);
  database.close();
  console.log("Kata sandi tersimpan. Semua perangkat harus masuk lagi.");
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    for await (const line of createInterface({ input: process.stdin })) return line;
    return "";
  }
  const password = await askHidden("Kata sandi baru: ");
  if ((await askHidden("Ulangi kata sandi: ")) !== password) {
    throw new UsageError("Kedua kata sandi tidak sama.");
  }
  return password;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      data: { type: "string" },
      port: { type: "string", default: "4173" },
      host: { type: "string", default: "127.0.0.1" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command = "start", file] = positionals;
  const folder = resolve(
    values.data ??
      process.env.PERSONAL_WORKSPACE_DATA ??
      join(homedir(), "personal-workspace-data"),
  );
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new UsageError(`Port “${values.port}” tidak valid.`);
  }

  // Data, backup, dan lampiran hanya untuk pemiliknya.
  process.umask(0o077);
  if (command === "start") await start(folder, values.host, port);
  else if (command === "password") await changePassword(folder);
  else if (command === "backup" && file) {
    const { database, backups } = await openData(folder);
    await backups.createAt(resolve(file));
    database.close();
    console.log(`Backup disimpan di ${resolve(file)}`);
  } else throw new UsageError(USAGE);
}

main().catch((error: unknown) => {
  const isUsage =
    error instanceof UsageError ||
    (error as NodeJS.ErrnoException).code?.startsWith("ERR_PARSE_ARGS");
  console.error(isUsage ? (error as Error).message : error);
  process.exit(isUsage ? EXIT_USAGE : 1);
});
