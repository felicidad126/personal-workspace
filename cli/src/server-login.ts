import { z } from "@/core/validation";
import { SyncApi } from "@/infrastructure/sync/sync-api";
import { readState, withLock, writeState } from "./state";

/** Cookie sesi setiap server, dalam file yang hanya dapat dibaca pemiliknya. */
const LOGINS_FILE = "logins.json";
const loginsSchema = z.record(z.string(), z.string());

const readLogins = async () => (await readState(LOGINS_FILE, loginsSchema)) ?? {};

const saveLogin = (url: string, cookie: string | undefined): Promise<void> =>
  withLock(async () => {
    const logins = new Map(Object.entries(await readLogins()));
    if (cookie) logins.set(url, cookie);
    else logins.delete(url);
    await writeState(LOGINS_FILE, Object.fromEntries(logins));
  });

/** Penghubung ke satu server, yang mengingat sesinya seperti browser. */
export async function connectTo(url: string): Promise<SyncApi> {
  let cookie = (await readLogins())[url];
  return new SyncApi(url, async (address, init) => {
    const response = await fetch(address, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...(cookie && { cookie }) },
    });
    const [received] = response.headers.getSetCookie();
    if (received !== undefined) {
      const [pair = ""] = received.split(";");
      // Server mengosongkannya saat keluar.
      cookie = pair.endsWith("=") ? undefined : pair;
      await saveLogin(url, cookie);
    }
    return response;
  });
}

export const forgetLogin = (url: string): Promise<void> => saveLogin(url, undefined);
