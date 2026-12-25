import type { TransactionRunner } from "@/core/types";
import type { KeyValueRepository } from "../model/key-value";
import type { Workspace, WorkspaceRepository } from "../model/workspace";

const DEFAULT_WORKSPACE_KEY = "defaultWorkspaceId";
const DEFAULT_WORKSPACE_NAME = "Personal Workspace";

export class WorkspaceService {
  readonly #transactions: TransactionRunner;
  readonly #workspaces: WorkspaceRepository;
  readonly #metadata: KeyValueRepository;

  constructor(
    transactions: TransactionRunner,
    workspaces: WorkspaceRepository,
    metadata: KeyValueRepository,
  ) {
    this.#transactions = transactions;
    this.#workspaces = workspaces;
    this.#metadata = metadata;
  }

  /**
   * Mengembalikan workspace default dan membuatnya saat first run. Pemeriksaan dan pembuatan
   * berada dalam satu transaksi, sehingga dua tab yang dibuka bersamaan tetap menghasilkan
   * satu workspace. Bila `metadata` kosong tetapi workspace sudah ada, misalnya setelah
   * restore, workspace itu yang dipakai.
   */
  ensureDefault(): Promise<Workspace> {
    return this.#transactions.run(["workspaces", "metadata"], async (tx) => {
      const defaultId = await this.#metadata.get(DEFAULT_WORKSPACE_KEY, tx);
      const workspaces = await this.#workspaces.list(tx);
      const workspace =
        workspaces.find(({ id }) => id === defaultId) ??
        workspaces[0] ??
        (await this.#workspaces.create({ name: DEFAULT_WORKSPACE_NAME }, tx));

      if (workspace.id !== defaultId) {
        await this.#metadata.set(DEFAULT_WORKSPACE_KEY, workspace.id, tx);
      }
      return workspace;
    });
  }
}
