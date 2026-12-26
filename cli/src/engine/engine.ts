import { createDataServices } from "@/app/data-services";
import { APP_VERSION } from "@/app/version";
import type { DomainEvent, EventBus } from "@/core/events";
import { today } from "@/core/utilities";
import { IdbBackupStorage } from "@/infrastructure/backup/idb-backup-storage";
import type { Database } from "@/infrastructure/database/db";
import { BackupService } from "@/modules/backup";
import type { CreatedBackup } from "@/modules/backup/model/backup-storage";
import { DATA_COMMANDS } from "../commands";
import { CliError, toFailure, type Failure } from "../errors";
import { ownValue } from "../parse";
import {
  eventsOf,
  revertChanges,
  summarizeChanges,
  type ChangeSummary,
} from "./change-set";
import { WriteRecorder, type RowChange } from "./write-recorder";

/** Bentuk JSON, karena dikirim ke dalam browser. */
export type EngineRequest =
  | {
      type: "run";
      command: string;
      input: Readonly<Record<string, unknown>>;
      confirmed: boolean;
    }
  /** Mengembalikan perubahan sebuah perintah. */
  | { type: "revert"; changes: readonly RowChange[] };

export type EngineReply =
  | {
      ok: true;
      data: unknown;
      changes: RowChange[];
      summary: ChangeSummary[];
      /** Data yang tidak lolos skema, sehingga tidak ikut dibaca. */
      unreadable: number;
    }
  | { ok: false; failure: Failure };

export interface Engine {
  execute(request: EngineRequest): Promise<EngineReply>;
  createBackup(): Promise<CreatedBackup>;
}

/** Menjalankan perintah lewat service aplikasi di atas database yang sudah terbuka. */
export async function createEngine(
  connection: Database,
  events: EventBus<DomainEvent>,
): Promise<Engine> {
  const recorder = new WriteRecorder(connection);
  const { db } = recorder;
  let unreadable = 0;
  const services = await createDataServices(db, events, () => {
    unreadable += 1;
  });
  const backup = new BackupService({
    storage: new IdbBackupStorage(db),
    metadata: services.metadata,
    events,
    appVersion: APP_VERSION,
    workspaceCreatedAt: services.workspace.createdAt,
    savePending: () => Promise.resolve(),
  });
  // Workspace kosong baru saja dibuat; itu bukan akibat sebuah perintah.
  await recorder.take();

  const run = async (request: EngineRequest): Promise<unknown> => {
    if (request.type === "revert") return revert(request.changes);
    const { command: name, input, confirmed } = request;
    const command = ownValue(DATA_COMMANDS, name);
    if (!command) throw new CliError("usage", `Tidak ada perintah “${name}”.`);
    const context = { ...services, backup, today: today(), confirmed };
    return command.run(context, input as never);
  };

  const revert = async (changes: readonly RowChange[]): Promise<void> => {
    await revertChanges(db, changes);
    // Tidak lewat service, jadi aplikasi yang sedang terbuka harus dikabari sendiri.
    const inverse = changes.map(({ store, key, before }) => ({
      store,
      key,
      ...(before && { after: before }),
    }));
    for (const event of eventsOf(inverse)) events.publish(event);
  };

  return {
    async execute(request) {
      unreadable = 0;
      try {
        const data = await run(request);
        const changes = await recorder.take();
        const summary = await summarizeChanges(db, changes);
        return { ok: true, data, changes, summary, unreadable };
      } catch (error) {
        // Perintah yang gagal di tengah tidak meninggalkan sebagian perubahannya.
        await revert(await recorder.take());
        await recorder.take();
        return { ok: false, failure: toFailure(error) };
      }
    },
    createBackup: () => backup.create(),
  };
}
