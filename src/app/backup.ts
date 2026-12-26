import { DAY_MS, systemClock } from "@/core/utilities";
import { downloadBackup, showRestoreResult } from "@/modules/backup";
import type { Banner, Banners } from "./banners";
import type { ErrorReporter } from "./error-reporting";
import type { Services } from "./services";

/** Menandai tab yang memulihkan backup, sehingga hasilnya hanya tampil di tab itu. */
const RESTORED_KEY = "restored-backup";

export interface BackupUi {
  start: () => void;
  /** Dipanggil setelah pengaturan pengingat berubah. */
  refreshReminder: () => void;
  onRestored: (createdAt: number) => void;
}

/** Pengingat backup, serta pemuatan ulang setelah seluruh data diganti. */
export function createBackupUi(
  {
    backup,
    settings,
    storage,
    sessions,
    events,
  }: Pick<Services, "backup" | "settings" | "storage" | "sessions" | "events">,
  banners: Banners,
  notify: (message: string) => void,
  onError: ErrorReporter,
): BackupUi {
  let isDue = false;
  let wasCreating = false;

  const draw = () => {
    banners.set("backup", isDue ? reminder() : undefined);
  };

  const refreshReminder = () => {
    // Izin penyimpanan menentukan seberapa sering pengguna diingatkan. Server membuat
    // backup sendiri setiap hari.
    if (!storage.status || backup.isShared) return;
    backup
      .isReminderDue(settings.current.backupReminderDays, storage.status.persisted)
      .then((result) => {
        isDue = result;
        draw();
      })
      .catch(onError);
  };

  const reminder = (): Banner => {
    const { isCreating, lastBackupAt } = backup.state;
    return {
      message: describeLastBackup(lastBackupAt, systemClock()),
      action: {
        label: isCreating ? "Membuat backup…" : "Buat backup",
        run: () => {
          // Hasilnya menyebut data yang tidak ikut, jadi harus terlihat di halaman mana pun.
          if (!isCreating) downloadBackup(backup).then(notify).catch(onError);
        },
      },
      dismiss: {
        label: "Besok saja",
        run: () => {
          backup.snoozeReminder().then(refreshReminder).catch(onError);
        },
      },
    };
  };

  const reload = async () => {
    await backup.whenIdle();
    // Perubahan pada data yang lama tidak boleh menimpa data yang baru dipulihkan.
    await sessions.discardAll();
    location.reload();
  };

  return {
    start() {
      storage.subscribe(refreshReminder);
      backup.subscribe(() => {
        const { isCreating } = backup.state;
        if (isCreating === wasCreating) return;
        wasCreating = isCreating;
        if (isCreating) draw();
        else refreshReminder();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") refreshReminder();
      });
      events.subscribe("workspace.restored", () => {
        // Tab yang memulihkan memuat ulang dirinya sendiri lewat `onRestored`.
        if (!backup.isRestoring) reload().catch(onError);
      });

      refreshReminder();
      backup.discardInterruptedRestore().catch(onError);
      const restoredAt = Number(sessionStorage.getItem(RESTORED_KEY));
      if (!restoredAt) return;
      sessionStorage.removeItem(RESTORED_KEY);
      showRestoreResult(backup, restoredAt, onError).catch(onError);
    },
    refreshReminder,
    onRestored(createdAt) {
      sessionStorage.setItem(RESTORED_KEY, String(createdAt));
      reload().catch(onError);
    },
  };
}

export function describeLastBackup(
  lastBackupAt: number | undefined,
  now: number,
): string {
  if (lastBackupAt === undefined) {
    return "Data ini belum pernah dibackup. Bila perangkat rusak atau data browser dihapus, semuanya ikut hilang.";
  }
  const days = Math.max(1, Math.floor((now - lastBackupAt) / DAY_MS));
  return `Backup terakhir ${days} hari lalu. Buat yang baru agar perubahan sejak itu tidak hilang.`;
}
