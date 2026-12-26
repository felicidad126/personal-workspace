import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { progressBar } from "@/shared/components/progress-bar";
import { selectField, type SelectOption } from "@/shared/components/select";
import { formatDateTime } from "@/shared/format";
import { mountView, type Unmount } from "@/shared/view";
import type { BackupService } from "../services/backup-service";
import type { IntegrityReport } from "../services/integrity";
import { downloadBackup, integrityResult } from "./backup-ui";
import { restoreFromFile } from "./restore-dialog";

export interface BackupSectionDeps<Days extends number> {
  backup: BackupService;
  /** Tidak ada bila server sudah membuat backup sendiri. */
  reminder?: {
    value: Days;
    options: readonly Days[];
    onChange: (days: Days) => void;
  };
  /** Dipanggil setelah seluruh data diganti, dengan waktu pembuatan backup-nya. */
  onRestored: (createdAt: number) => void;
  onError: (error: unknown) => void;
}

interface SectionState<Days> {
  reminderDays: Days | undefined;
  createResult: string;
  isChecking: boolean;
  report: IntegrityReport | undefined;
}

const reminderOption = (days: number): SelectOption<string> => ({
  value: String(days),
  label: days === 0 ? "Jangan ingatkan" : `Setiap ${days} hari`,
});

/** Membuat backup, memulihkannya, dan memeriksa keutuhan data. */
export function mountBackupSection<Days extends number>(
  root: HTMLElement,
  { backup, reminder, onRestored, onError }: BackupSectionDeps<Days>,
): Unmount {
  const store = createStore<SectionState<Days>>({
    reminderDays: reminder?.value,
    createResult: "",
    isChecking: false,
    report: undefined,
  });

  const create = async () => {
    store.set({ createResult: "" });
    store.set({ createResult: await downloadBackup(backup) });
  };
  const chooseFile = () => {
    root.querySelector<HTMLInputElement>("input[type=file]")?.click();
  };
  const restore = async (input: HTMLInputElement) => {
    const [file] = input.files ?? [];
    // Dikosongkan agar file yang sama dapat dipilih lagi.
    input.value = "";
    if (!file) return;
    const createdAt = await restoreFromFile(file, backup);
    if (createdAt !== undefined) onRestored(createdAt);
  };
  const examine = async (load: () => Promise<IntegrityReport>) => {
    store.set({ isChecking: true, report: undefined });
    try {
      store.set({ report: await load() });
    } finally {
      store.set({ isChecking: false });
    }
  };

  const createField = ({ createResult }: SectionState<Days>): TemplateResult => {
    const { lastBackupAt, isCreating, progress } = backup.state;
    return html`
      <dl class="details">
        <div>
          <dt>Backup terakhir</dt>
          <dd>
            ${lastBackupAt === undefined ? "Belum pernah" : formatDateTime(lastBackupAt)}
          </dd>
        </div>
      </dl>
      <div class="field">
        <div class="button-row">
          <button
            class="button"
            data-variant="primary"
            type="button"
            aria-disabled=${isCreating ? "true" : nothing}
            @click=${() => {
              if (!isCreating) create().catch(onError);
            }}
          >
            Buat backup
          </button>
          <button class="button" type="button" @click=${chooseFile}>
            Pulihkan dari backup…
          </button>
        </div>
        ${isCreating ? progressBar("Membuat backup", progress) : nothing}
        <p class="field-hint" role="status">${createResult}</p>
      </div>
    `;
  };

  const integrityField = ({
    isChecking,
    report,
  }: SectionState<Days>): TemplateResult => html`
    <div class="field">
      <button
        class="button"
        type="button"
        aria-describedby="integrity-hint"
        aria-disabled=${isChecking ? "true" : nothing}
        @click=${() => {
          if (!isChecking) examine(() => backup.checkIntegrity()).catch(onError);
        }}
      >
        Periksa keutuhan data
      </button>
      <p id="integrity-hint" class="field-hint">
        Mencari tautan yang putus, lampiran yang hilang, dan data yang rusak.
      </p>
      <div role="status">
        ${isChecking ? html`<p>Memeriksa data…</p>` : nothing}
        ${
          report
            ? integrityResult(report, () => {
                examine(() => backup.repair(report)).catch(onError);
              })
            : nothing
        }
      </div>
    </div>
  `;

  const unsubscribe = backup.subscribe(() => {
    store.set({});
  });
  const unmount = mountView(
    root,
    store,
    (state) => html`
      <h2>Backup</h2>
      <p>
        Satu file ZIP berisi semua catatan, tugas, project, database, lampiran, dan
        pengaturan. Simpan di luar perangkat ini. File itu tidak dienkripsi, jadi siapa
        pun yang memilikinya dapat membaca isinya.
      </p>
      ${
        backup.isShared
          ? html`<p>
              Server sudah membuat backup sendiri setiap hari. File dari sini berguna
              sebagai salinan di luar server, untuk berjaga-jaga bila server itu rusak.
            </p>`
          : nothing
      }
      ${createField(state)}
      ${
        reminder
          ? selectField({
              label: "Ingatkan untuk membuat backup",
              options: reminder.options.map(reminderOption),
              value: String(state.reminderDays),
              onChange: (value) => {
                const days = reminder.options.find((option) => String(option) === value);
                if (days === undefined) return;
                store.set({ reminderDays: days });
                reminder.onChange(days);
              },
            })
          : nothing
      }
      ${integrityField(state)}
      <input
        type="file"
        accept=".zip,application/zip"
        hidden
        @change=${({ currentTarget }: Event) => {
          restore(currentTarget as HTMLInputElement).catch(onError);
        }}
      />
    `,
  );
  backup.load().catch(onError);

  return () => {
    unsubscribe();
    unmount();
  };
}
