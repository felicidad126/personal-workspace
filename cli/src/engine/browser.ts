import { createEventBus, type DomainEvent } from "@/core/events";
import { DATABASE_NAME, openDatabase } from "@/infrastructure/database/db";
import { MIGRATIONS } from "@/infrastructure/database/migrations";
import { connectTabs } from "@/infrastructure/events/connect-tabs";
import { SYNC_DATABASE_NAME } from "@/modules/sync/model/protocol";
import { CliError, toFailure, type Failure } from "../errors";
import {
  createEngine,
  type Engine,
  type EngineReply,
  type EngineRequest,
} from "./engine";

/**
 * Titik masuk yang disuntikkan CLI ke dalam halaman aplikasi. Bekerja seperti tab lain:
 * membuka database yang sama, dan mengabarkan perubahannya lewat event antar-tab.
 */

const STARTUP_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 50;

export const execute = (request: EngineRequest): Promise<EngineReply> =>
  withEngine((engine) => engine.execute(request)).catch((error: unknown) => ({
    ok: false,
    failure: toFailure(error),
  }));

export const createBackup = (): Promise<Blob | Failure> =>
  withEngine(async (engine) => (await engine.createBackup()).file).catch(toFailure);

async function withEngine<T>(work: (engine: Engine) => Promise<T>): Promise<T> {
  await waitForDatabase();
  await assertStandalone();
  const db = await openDatabase();
  const events = createEventBus<DomainEvent>(console.error);
  const disconnect = connectTabs(events);
  try {
    return await work(await createEngine(db, events));
  } finally {
    disconnect();
    db.close();
  }
}

/** Perubahan lewat koneksi lain tidak diketahui sinkronisasi aplikasi, jadi tertunda. */
async function assertStandalone(): Promise<void> {
  const databases = await indexedDB.databases();
  if (databases.some(({ name }) => name === SYNC_DATABASE_NAME)) {
    throw new CliError(
      "browser",
      `Aplikasi ini terhubung ke server. Pakai “connect ${location.origin}”.`,
    );
  }
}

/**
 * Database hanya dibuat dan dinaikkan versinya oleh aplikasi. Bila CLI yang melakukannya,
 * aplikasi yang sedang terbuka akan terputus dari datanya.
 */
async function waitForDatabase(): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  for (;;) {
    const version = (await indexedDB.databases()).find(
      ({ name }) => name === DATABASE_NAME,
    )?.version;
    if (version === MIGRATIONS.length) return;
    if (version !== undefined && version > MIGRATIONS.length) {
      throw new CliError("browser", "Aplikasinya lebih baru dari CLI ini. Perbarui CLI.");
    }
    if (Date.now() > deadline) {
      throw new CliError(
        "browser",
        version === undefined
          ? `Personal Workspace tidak ditemukan di ${location.origin}${location.pathname}.`
          : "Aplikasinya lebih lama dari CLI ini. Muat ulang aplikasinya, lalu coba lagi.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}
