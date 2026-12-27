import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import type { AttachmentService } from "@/modules/attachments";
import { mountBackupSection, type BackupService } from "@/modules/backup";
import { pageHeader } from "@/shared/components/page-header";
import { radioGroup } from "@/shared/components/radio-group";
import { formatBytes } from "@/shared/format";
import { mountView, type Unmount } from "@/shared/view";
import type { StorageStatus } from "../model/device-storage";
import { BACKUP_REMINDER_DAYS, type Theme } from "../model/settings";
import type { SettingsService } from "../services/settings-service";
import type { StorageService } from "../services/storage-service";
import { mountAppSection, type AppSectionDeps } from "./app-section";

interface SettingsPageDeps {
  settings: SettingsService;
  storage: StorageService;
  attachments: AttachmentService;
  backup: BackupService;
  /** Dipanggil setelah seluruh data diganti, dengan waktu pembuatan backup-nya. */
  onRestored: (createdAt: number) => void;
  onReminderChange: () => void;
  /** Ada bila data ini mengikuti sebuah server. */
  mountSync?: (root: HTMLElement) => Unmount;
  app: Omit<AppSectionDeps, "isShared" | "onError">;
  onThemeChange: (theme: Theme) => void;
  onError: (error: unknown) => void;
}

interface SettingsPageState {
  theme: Theme;
  storage: StorageStatus | undefined;
  cleanupResult: string;
}

const THEME_OPTIONS = [
  { value: "system", label: "Ikuti sistem" },
  { value: "light", label: "Terang" },
  { value: "dark", label: "Gelap" },
] as const satisfies readonly { value: Theme; label: string }[];

const usageText = ({ usage, quota }: StorageStatus): string => {
  if (usage === undefined) return "Tidak tersedia di browser ini";
  if (quota === undefined) return formatBytes(usage);
  return `${formatBytes(usage)} dari sekitar ${formatBytes(quota)}`;
};

/** Di mode server, hanya tulisan yang belum terkirim yang dapat hilang bersama browser. */
const PROTECTION_TEXTS = {
  device: {
    persisted:
      "Browser tidak akan menghapus data ini secara otomatis. Data tetap hilang bila Anda membersihkan data situs.",
    temporary:
      "Browser dapat menghapus data ini saat ruang perangkat menipis. Izin permanen diminta lagi setiap kali aplikasi dibuka.",
  },
  server: {
    persisted:
      "Catatan Anda tersimpan di server. Browser juga tidak akan menghapus salinannya di sini secara otomatis. Bila Anda membersihkan data situs, hanya tulisan yang belum terkirim yang hilang.",
    temporary:
      "Catatan Anda tersimpan di server. Saat ruang perangkat menipis, browser dapat menghapus salinannya di sini, termasuk tulisan yang belum terkirim. Izin permanen diminta lagi setiap kali aplikasi dibuka.",
  },
} as const;

const storageDetails = (status: StorageStatus, isShared: boolean): TemplateResult => html`
  <dl class="details">
    <div>
      <dt>Perlindungan data</dt>
      <dd>
        <strong>${status.persisted ? "Permanen" : "Sementara"}</strong>
        <p>
          ${
            PROTECTION_TEXTS[isShared ? "server" : "device"][
              status.persisted ? "persisted" : "temporary"
            ]
          }
        </p>
      </dd>
    </div>
    <div>
      <dt>Pemakaian</dt>
      <dd>${usageText(status)}</dd>
    </div>
  </dl>
`;

export function mountSettingsPage(root: HTMLElement, deps: SettingsPageDeps): Unmount {
  const { settings, storage, attachments, app, onThemeChange, onError } = deps;
  const { isShared } = deps.backup;
  const store = createStore<SettingsPageState>({
    theme: settings.current.theme,
    storage: storage.status,
    cleanupResult: "",
  });

  const cleanUp = async () => {
    const { count, bytes } = await attachments.collectGarbage();
    store.set({
      cleanupResult:
        count === 0
          ? "Tidak ada lampiran yang perlu dibersihkan."
          : `${count} lampiran dihapus, ${formatBytes(bytes)} dikosongkan.`,
    });
    await storage.refresh();
  };

  const changeTheme = (theme: Theme) => {
    store.set({ theme });
    onThemeChange(theme);
    settings.set("theme", theme).catch(onError);
  };

  const unsubscribe = storage.subscribe(() => {
    store.set({ storage: storage.status });
  });
  const unmount = mountView(
    root,
    store,
    (state) => html`
      <div class="page">
        ${pageHeader("Pengaturan")}
        <section class="section">
          <h2>Tampilan</h2>
          ${radioGroup({
            name: "theme",
            legend: "Tema",
            options: THEME_OPTIONS,
            value: state.theme,
            onChange: changeTheme,
          })}
        </section>
        ${deps.mountSync ? html`<section class="section" data-section="sync"></section>` : nothing}
        <section class="section" data-section="backup"></section>
        <section class="section">
          <h2>Penyimpanan</h2>
          <p>
            ${
              deps.mountSync
                ? "Browser ini menyimpan salinan semua data di server Anda, agar tetap dapat dipakai tanpa sambungan."
                : "Semua data disimpan di browser ini, tidak dikirim ke mana pun."
            }
          </p>
          ${state.storage ? storageDetails(state.storage, isShared) : nothing}
          <div class="field">
            <button
              class="button"
              type="button"
              aria-describedby="cleanup-hint"
              @click=${() => {
                cleanUp().catch(onError);
              }}
            >
              Bersihkan lampiran
            </button>
            <p id="cleanup-hint" class="field-hint">
              Menghapus lampiran berumur lebih dari 24 jam yang tidak lagi dipakai catatan
              mana pun. Juga berjalan otomatis sekali sehari.
            </p>
            <p role="status">${state.cleanupResult}</p>
          </div>
        </section>
        <section class="section" data-section="app"></section>
      </div>
    `,
  );
  const sectionOf = (name: string): HTMLElement => {
    const section = root.querySelector<HTMLElement>(`[data-section="${name}"]`);
    if (!section) throw new Error(`Bagian ${name} tidak ada di halaman Pengaturan`);
    return section;
  };
  const reminder = {
    value: settings.current.backupReminderDays,
    options: BACKUP_REMINDER_DAYS,
    onChange: (days: (typeof BACKUP_REMINDER_DAYS)[number]) => {
      settings.set("backupReminderDays", days).then(deps.onReminderChange).catch(onError);
    },
  };
  const unmountSections = [
    ...(deps.mountSync ? [deps.mountSync(sectionOf("sync"))] : []),
    mountBackupSection(sectionOf("backup"), {
      backup: deps.backup,
      ...(!deps.mountSync && { reminder }),
      onRestored: deps.onRestored,
      onError,
    }),
    mountAppSection(sectionOf("app"), { ...app, isShared, onError }),
  ];
  storage.refresh().catch(onError);

  return () => {
    unsubscribe();
    for (const unmountSection of unmountSections) unmountSection();
    unmount();
  };
}
