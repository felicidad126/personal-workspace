import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { progressBar } from "@/shared/components/progress-bar";
import { describeError } from "@/shared/error-message";
import { formatDateTime } from "@/shared/format";
import { createView } from "@/shared/view";
import type { RecordCounts } from "../model/backup-format";
import type { OpenedBackup } from "../model/backup-storage";
import type { BackupService } from "../services/backup-service";
import { COUNT_LABELS, countedStores, downloadBackup, formatCount } from "./backup-ui";

interface RestoreState {
  step: "checking" | "preview" | "restoring" | "failed";
  progress: number | undefined;
  /** Hasil membuat backup data saat ini, atau penyebab kegagalan. */
  message: string;
  isBackingUp: boolean;
}

interface Preview {
  opened: OpenedBackup;
  current: RecordCounts;
}

const TITLES: Record<RestoreState["step"], string> = {
  checking: "Memeriksa backup",
  preview: "Pulihkan backup ini?",
  restoring: "Memulihkan backup",
  failed: "Backup tidak dipulihkan",
};

/**
 * Memeriksa `file`, meminta persetujuan, lalu menggantikan seluruh data. Mengembalikan waktu
 * pembuatan backup bila datanya sudah diganti.
 */
export function restoreFromFile(
  file: File,
  backup: BackupService,
): Promise<number | undefined> {
  const store = createStore<RestoreState>({
    step: "checking",
    progress: undefined,
    message: "",
    isBackingUp: false,
  });
  let unmount: (() => void) | undefined;
  let close: (createdAt?: number) => void = () => undefined;

  return openDialog<number>(
    (dialog, closeDialog) => {
      close = closeDialog;
      let preview: Preview | undefined;

      const goTo = (step: RestoreState["step"], message = "") => {
        store.set({ step, message, progress: undefined });
        view.flush();
        // Tombol langkah sebelumnya sudah hilang; judul baru sekaligus dibacakan.
        dialog.querySelector("h1")?.focus();
      };
      const fail = (error: unknown) => {
        console.error(error);
        goTo("failed", describeError(error));
      };
      const onProgress = (progress: number | undefined) => {
        store.set({ progress });
      };

      const check = async () => {
        const opened = await backup.open(file, onProgress);
        preview = { opened, current: await backup.count() };
        if (dialog.open) goTo("preview");
      };
      const restore = async ({ opened }: Preview) => {
        goTo("restoring");
        await backup.restore(opened, onProgress);
        close(opened.manifest.createdAt);
      };
      const backUpFirst = async () => {
        store.set({ isBackingUp: true, message: "Membuat backup data saat ini…" });
        try {
          store.set({ message: await downloadBackup(backup) });
        } catch (error) {
          store.set({ message: describeError(error) });
        }
        store.set({ isBackingUp: false });
      };

      const body = (state: RestoreState): TemplateResult => {
        switch (state.step) {
          case "checking":
            return html`
              ${progressBar(`Membaca “${file.name}”`, state.progress)}
              <div class="dialog-actions">
                <button
                  class="button"
                  type="button"
                  @click=${() => {
                    close();
                  }}
                >
                  Batal
                </button>
              </div>
            `;
          case "preview": {
            if (!preview) return html``;
            const shown = preview;
            const place = backup.isShared
              ? "di server dan semua perangkat Anda"
              : "di perangkat ini";
            const hasUserData = backup.hasUserData(shown.current);
            return previewTemplate(shown, state, hasUserData, place, {
              onCancel: () => {
                close();
              },
              onBackUpFirst: () => void backUpFirst(),
              onConfirm: () => {
                restore(shown).catch(fail);
              },
            });
          }
          case "restoring":
            return html`
              ${progressBar("Mengganti data", state.progress)}
              <p>Bila aplikasi tertutup sebelum selesai, data yang lama tetap utuh.</p>
            `;
          case "failed":
            return html`
              <p>${state.message}</p>
              <p>Data di perangkat ini tidak berubah.</p>
              <div class="dialog-actions">
                <button
                  class="button"
                  data-variant="primary"
                  type="button"
                  @click=${() => {
                    close();
                  }}
                >
                  Tutup
                </button>
              </div>
            `;
        }
      };

      const view = createView(
        dialog,
        store,
        (state) => html`
          <h1 tabindex="-1">${TITLES[state.step]}</h1>
          ${body(state)}
        `,
      );
      unmount = view.unmount;
      check().catch(fail);
    },
    {
      onCloseRequest: () => {
        // Penggantian data tidak dapat dihentikan; dialognya menunggu sampai selesai.
        if (store.get().step !== "restoring") close();
      },
    },
  ).finally(() => unmount?.());
}

interface PreviewActions {
  onCancel: () => void;
  onBackUpFirst: () => void;
  onConfirm: () => void;
}

const previewTemplate = (
  { opened: { manifest }, current }: Preview,
  { message, isBackingUp }: RestoreState,
  hasUserData: boolean,
  place: string,
  { onCancel, onBackUpFirst, onConfirm }: PreviewActions,
): TemplateResult => html`
  <p>
    Backup dibuat ${formatDateTime(manifest.createdAt)}.
    ${
      hasUserData
        ? html`Isinya <strong>menggantikan semua data</strong> dan pengaturan ${place}.
            Tindakan ini tidak dapat dibatalkan.`
        : nothing
    }
  </p>
  <table class="count-table">
    <thead>
      <tr>
        <th scope="col">Isi</th>
        <th scope="col">Di backup</th>
        <th scope="col">Di perangkat ini</th>
      </tr>
    </thead>
    <tbody>
      ${countedStores.map(
        (store) => html`
          <tr>
            <th scope="row">${COUNT_LABELS[store]}</th>
            <td>${formatCount(manifest.counts[store] ?? 0)}</td>
            <td>${formatCount(current[store])}</td>
          </tr>
        `,
      )}
    </tbody>
  </table>
  ${
    hasUserData
      ? html`
          <div class="field">
            <button
              class="button"
              type="button"
              aria-disabled=${isBackingUp ? "true" : nothing}
              @click=${isBackingUp ? nothing : onBackUpFirst}
            >
              Backup data saat ini dulu
            </button>
            <p class="field-hint" role="status">${message}</p>
          </div>
        `
      : nothing
  }
  <div class="dialog-actions">
    <button class="button" type="button" @click=${onCancel}>Batal</button>
    <button
      class="button"
      data-variant=${hasUserData ? "danger" : "primary"}
      type="button"
      aria-disabled=${isBackingUp ? "true" : nothing}
      @click=${isBackingUp ? nothing : onConfirm}
    >
      ${hasUserData ? "Ganti semua data" : "Pulihkan data"}
    </button>
  </div>
`;
