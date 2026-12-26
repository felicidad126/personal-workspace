import { mkdir, open, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "@/core/validation";
import { CliError } from "./errors";
import { writeFileSafely } from "./files";

/** Folder pribadi CLI: pilihan workspace, riwayat undo, dan profil Chrome. */
export const HOME =
  process.env.PERSONAL_WORKSPACE_CLI_HOME ??
  join(homedir(), ".cli-anything-personal-workspace");

export const CHROME_PROFILE = join(HOME, "chrome");

const LOCK_FILE = join(HOME, "lock");
const LOCK_TIMEOUT_MS = 30_000;
const LOCK_POLL_MS = 100;

export const createHome = async (): Promise<void> => {
  await mkdir(HOME, { recursive: true, mode: 0o700 });
};

/** Membaca file JSON di folder CLI. `undefined` bila belum ada atau isinya tidak dikenal. */
export async function readState<T>(
  name: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const text = await readFile(join(HOME, name), "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

export const writeState = (name: string, value: unknown): Promise<void> =>
  writeFileSafely(join(HOME, name), JSON.stringify(value));

export const selectionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file"), path: z.string() }),
  z.object({ type: z.literal("browser"), url: z.string() }),
  z.object({ type: z.literal("server"), url: z.string() }),
]);
/** Workspace yang dipakai bila perintah tidak menyebutnya. */
export type Selection = z.infer<typeof selectionSchema>;

/** Menjalankan `work` tanpa ada CLI lain yang bekerja pada saat yang sama. */
export async function withLock<T>(work: () => Promise<T>): Promise<T> {
  await createHome();
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  while (!(await tryLock())) {
    if (Date.now() > deadline) {
      throw new CliError(
        "conflict",
        `CLI lain masih bekerja. Bila tidak ada, hapus ${LOCK_FILE}.`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
  try {
    return await work();
  } finally {
    await rm(LOCK_FILE, { force: true });
  }
}

async function tryLock(): Promise<boolean> {
  try {
    const file = await open(LOCK_FILE, "wx", 0o600);
    await file.writeFile(String(process.pid));
    await file.close();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const owner = Number(await readFile(LOCK_FILE, "utf8").catch(() => ""));
  // Kosong berarti pemiliknya baru saja membuatnya dan belum menulis nomornya.
  if (owner && !isRunning(owner)) await rm(LOCK_FILE, { force: true });
  return false;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
