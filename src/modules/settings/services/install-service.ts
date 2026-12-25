import { systemClock, type Clock } from "@/core/utilities";
import type { AppInstaller, InstallMethod } from "../model/app-installer";
import type { KeyValueRepository } from "../model/key-value";

const DISMISSED_KEY = "installInviteDismissedAt";

export class InstallService {
  readonly #installer: AppInstaller;
  readonly #metadata: KeyValueRepository;
  readonly #clock: Clock;

  constructor(
    installer: AppInstaller,
    metadata: KeyValueRepository,
    clock: Clock = systemClock,
  ) {
    this.#installer = installer;
    this.#metadata = metadata;
    this.#clock = clock;
  }

  get method(): InstallMethod {
    return this.#installer.method;
  }

  subscribe(listener: () => void): () => void {
    return this.#installer.subscribe(listener);
  }

  install(): Promise<void> {
    return this.#installer.prompt();
  }

  async isInviteDismissed(): Promise<boolean> {
    return (await this.#metadata.get(DISMISSED_KEY)) !== undefined;
  }

  /** Ajakan memasang tidak ditampilkan lagi. Pemasangan tetap tersedia di Settings. */
  dismissInvite(): Promise<void> {
    return this.#metadata.set(DISMISSED_KEY, this.#clock());
  }
}
