import { html } from "lit-html";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { formatDateTime } from "@/shared/format";
import { mountView } from "@/shared/view";
import type { RecordCounts } from "../model/backup-format";
import type { BackupService } from "../services/backup-service";
import type { IntegrityReport } from "../services/integrity";
import { integrityResult, summarizeCounts } from "./backup-ui";

/** Memeriksa data yang baru dipulihkan dan menampilkan hasilnya. */
export async function showRestoreResult(
  backup: BackupService,
  createdAt: number,
  onError: (error: unknown) => void,
): Promise<void> {
  const [counts, report] = await Promise.all([backup.count(), backup.checkIntegrity()]);
  const store = createStore<{ counts: RecordCounts; report: IntegrityReport }>({
    counts,
    report,
  });
  let unmount: (() => void) | undefined;

  await openDialog((dialog, close) => {
    const repair = () => {
      backup.repair(store.get().report).then((repaired) => {
        store.set({ report: repaired });
      }, onError);
    };
    unmount = mountView(
      dialog,
      store,
      (state) => html`
        <h1>Backup dipulihkan</h1>
        <p>
          Data dari ${formatDateTime(createdAt)} sudah ada di perangkat ini:
          ${summarizeCounts(state.counts)}.
        </p>
        <div role="status">${integrityResult(state.report, repair)}</div>
        <div class="dialog-actions">
          <button
            class="button"
            data-variant="primary"
            type="button"
            autofocus
            @click=${() => {
              close();
            }}
          >
            Selesai
          </button>
        </div>
      `,
    );
  });
  unmount?.();
}
