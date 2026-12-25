import type { KeyValueRepository } from "../model/key-value";
import { settingsSchema, type Settings } from "../model/settings";

export class SettingsService {
  readonly #repository: KeyValueRepository;
  #current = settingsSchema.parse({});

  constructor(repository: KeyValueRepository) {
    this.#repository = repository;
  }

  /** Preferensi terakhir yang dimuat atau disimpan di tab ini. */
  get current(): Settings {
    return this.#current;
  }

  async load(): Promise<Settings> {
    this.#current = settingsSchema.parse(await this.#repository.getAll());
    return this.#current;
  }

  async set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
    this.#current = { ...this.#current, [key]: value };
    await this.#repository.set(key, value);
  }
}
