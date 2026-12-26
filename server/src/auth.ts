import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { SyncDatabase } from "./sync-database";

export const PASSWORD_KEY = "password";
export const MIN_PASSWORD_LENGTH = 8;

const HASH_BYTES = 32;
const COST = 32768;

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const hashPassword = (password: string, salt: Buffer, cost: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const options = { N: cost, maxmem: 256 * cost * 8 };
    scrypt(password.normalize("NFKC"), salt, HASH_BYTES, options, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });

/** Satu kata sandi untuk satu pemilik, dan satu sesi untuk setiap perangkat. */
export class Auth {
  readonly #database: SyncDatabase;
  readonly #clock: () => number;
  /** Waktu setiap kegagalan terakhir, dari perangkat mana pun. */
  #failures: number[] = [];

  constructor(database: SyncDatabase, clock: () => number = Date.now) {
    this.#database = database;
    this.#clock = clock;
  }

  get hasPassword(): boolean {
    return this.#database.getMeta(PASSWORD_KEY) !== undefined;
  }

  /** Semua perangkat harus masuk lagi dengan kata sandi yang baru. */
  async setPassword(password: string): Promise<void> {
    const salt = randomBytes(16);
    const hash = await hashPassword(password, salt, COST);
    const parts = [COST, salt.toString("base64"), hash.toString("base64")];
    this.#database.setMeta(PASSWORD_KEY, parts.join("$"));
    this.#database.deleteAllSessions();
  }

  /** Lama menunggu dalam detik bila terlalu banyak percobaan gagal; 0 bila boleh mencoba. */
  get retryAfterSeconds(): number {
    const now = this.#clock();
    this.#failures = this.#failures.filter((at) => now - at < FAILURE_WINDOW_MS);
    const [oldest = now] = this.#failures;
    return this.#failures.length < MAX_FAILURES
      ? 0
      : Math.ceil((oldest + FAILURE_WINDOW_MS - now) / 1000);
  }

  /** Mengembalikan token sesi baru, atau `undefined` bila kata sandinya salah. */
  async signIn(password: string): Promise<string | undefined> {
    // Dicatat sebelum diperiksa, agar percobaan yang bersamaan tidak melewati batasnya.
    const attempt = this.#clock();
    this.#failures.push(attempt);
    const [cost, salt = "", expected = ""] =
      this.#database.getMeta(PASSWORD_KEY)?.split("$") ?? [];
    const hash = await hashPassword(
      password,
      Buffer.from(salt, "base64"),
      Number(cost ?? COST),
    );
    const known = Buffer.from(expected, "base64");
    if (known.length !== hash.length || !timingSafeEqual(known, hash)) return undefined;

    this.#failures.splice(this.#failures.indexOf(attempt), 1);
    const token = randomBytes(32).toString("base64url");
    this.#database.addSession(token);
    return token;
  }
}
