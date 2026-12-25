import type { Transaction } from "@/core/types";
import { systemClock, type Clock } from "@/core/utilities";
import type {
  KeyValueEntry,
  KeyValueRepository,
} from "@/modules/settings/model/key-value";
import type { Database } from "../db";
import { withStore, type IdbTransaction } from "../transaction";

export class IdbKeyValueRepository implements KeyValueRepository {
  readonly #db: Database;
  readonly #store: "settings" | "metadata";
  readonly #clock: Clock;

  constructor(db: Database, store: "settings" | "metadata", clock: Clock = systemClock) {
    this.#db = db;
    this.#store = store;
    this.#clock = clock;
  }

  get(key: string, tx?: Transaction): Promise<unknown> {
    return withStore(this.#db, this.#store, "readonly", tx, async (active) => {
      const entry = (await active.objectStore(this.#store).get(key)) as
        KeyValueEntry | undefined;
      return entry?.value;
    });
  }

  getAll(): Promise<Record<string, unknown>> {
    return withStore(this.#db, this.#store, "readonly", undefined, async (active) => {
      const entries = (await active.objectStore(this.#store).getAll()) as KeyValueEntry[];
      return Object.fromEntries(entries.map(({ key, value }) => [key, value]));
    });
  }

  set(key: string, value: unknown, tx?: Transaction): Promise<void> {
    return withStore(this.#db, this.#store, "readwrite", tx, async (active) => {
      const entry: KeyValueEntry = { key, value, updatedAt: this.#clock() };
      await (active as IdbTransaction<"readwrite">).objectStore(this.#store).put(entry);
    });
  }
}
