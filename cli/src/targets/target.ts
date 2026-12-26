import type { EngineReply, EngineRequest } from "../engine/engine";
import type { History } from "../history";

/** Tempat data yang sedang dikelola. */
export interface Target {
  /** Membedakan riwayat undo setiap tempat. */
  readonly key: string;
  /** `history` belum memuat perintah ini; pemanggil yang mencatatnya. */
  execute(request: EngineRequest, history: History): Promise<EngineReply>;
  createBackup(): Promise<Uint8Array>;
  /** Melepas yang sedang terbuka. Perintah berikutnya membukanya lagi. */
  close(): Promise<void>;
}
