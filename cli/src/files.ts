import { randomUUID } from "node:crypto";
import { access, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { CliError } from "./errors";

export const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** Jalur lengkap; tautan simbolik diikuti agar yang diganti adalah file aslinya. */
export const fullPath = (path: string): Promise<string> =>
  realpath(path).catch(() => resolve(path));

/** Menulis lewat file sementara, sehingga file yang lama tetap utuh bila terhenti. */
export async function writeFileSafely(
  path: string,
  content: Uint8Array | string,
): Promise<void> {
  const temporary = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw describeFileError(error, path);
  }
}

export async function readFileOrFail(path: string): Promise<Buffer<ArrayBuffer>> {
  try {
    return await readFile(path);
  } catch (error) {
    throw describeFileError(error, path);
  }
}

function describeFileError(error: unknown, path: string): CliError {
  const { code = "" } = error as NodeJS.ErrnoException;
  const reason = {
    ENOENT: "tidak ditemukan",
    EACCES: "tidak boleh diakses",
    EPERM: "tidak boleh diakses",
    EISDIR: "adalah folder, bukan file",
    ENOSPC: "tidak dapat ditulis karena penyimpanan penuh",
  }[code];
  return new CliError("file", `${path} ${reason ?? `gagal diakses (${code})`}.`);
}
