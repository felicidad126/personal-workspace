import type { AppServiceWorker } from "@/infrastructure/pwa/app-service-worker";
import type { BackupService } from "@/modules/backup";
import type { NoteSessions } from "@/modules/notes";
import {
  isManualInstall,
  isStorageNearlyFull,
  openInstallGuide,
  shouldInviteToInstall,
  type InstallMethod,
  type InstallService,
  type StorageService,
} from "@/modules/settings";
import { formatBytes } from "@/shared/format";
import type { Banner, Banners } from "./banners";

export interface PwaDeps {
  banners: Banners;
  serviceWorker: AppServiceWorker;
  sessions: NoteSessions;
  backup: BackupService;
  install: InstallService;
  storage: StorageService;
  notify: (message: string) => void;
  onError: (error: unknown) => void;
}

/** Memasang versi baru, ajakan memasang aplikasi, dan peringatan penyimpanan. */
export function startPwa(deps: PwaDeps): void {
  const { storage, onError } = deps;
  // Dev server tidak memiliki service worker.
  if (import.meta.env.PROD) offerUpdates(deps);

  warnWhenStorageIsNearlyFull(deps);
  // Ajakan memasang menunggu izin penyimpanan. Di Firefox, izin itu baru terjawab setelah
  // pengguna menanggapi pertanyaannya, atau tidak pernah.
  storage
    .ensurePersistent()
    .then(() => inviteToInstall(deps))
    .catch(onError);
}

/** Isian yang belum dikirim akan hilang bila halaman dimuat ulang. */
const hasPendingInput = (): boolean =>
  document.querySelector("dialog[open]") !== null ||
  (document.activeElement?.matches("input, textarea") ?? false);

export function offerUpdates({
  banners,
  serviceWorker,
  sessions,
  backup,
  notify,
  onError,
}: Omit<PwaDeps, "install" | "storage">): void {
  let isPostponed = false;
  let isReplaced = false;

  const saveAll = async () => (await sessions.flushAll()).length === 0;

  const update = async () => {
    if (await saveAll()) serviceWorker.activateUpdate();
    else {
      notify(
        "Versi baru belum dipasang karena ada catatan yang belum tersimpan. Buka catatan itu, simpan, lalu coba lagi.",
      );
    }
  };

  const draw = () => {
    if (isReplaced) return;
    const isOffered = serviceWorker.hasUpdate && !isPostponed;
    banners.set("update", isOffered ? offer : undefined);
  };

  const offer: Banner = {
    message: "Versi baru aplikasi ini sudah siap.",
    action: {
      label: "Perbarui",
      run: () => {
        update().catch(onError);
      },
    },
    dismiss: {
      label: "Nanti",
      run: () => {
        isPostponed = true;
        draw();
      },
    },
  };

  const reload = async () => {
    isReplaced = true;
    // Memuat ulang di tengah pembuatan backup akan membatalkan unduhannya.
    await backup.whenIdle();
    if (!hasPendingInput() && (await saveAll())) {
      location.reload();
      return;
    }
    banners.set("update", {
      message: "Versi baru sudah aktif. Muat ulang halaman ini untuk memakainya.",
      action: {
        label: "Muat ulang",
        run: () => {
          location.reload();
        },
      },
    });
  };

  serviceWorker.subscribe(draw);
  serviceWorker
    .start(() => {
      reload().catch(onError);
    })
    // Aplikasi tetap berfungsi tanpa service worker; Settings menunjukkan statusnya.
    .catch(console.error);
}

export function warnWhenStorageIsNearlyFull({
  banners,
  storage,
}: Pick<PwaDeps, "banners" | "storage">): void {
  let isDismissed = false;

  const draw = () => {
    const { usage = 0, quota = 0 } = storage.status ?? {};
    const isWarned = !isDismissed && isStorageNearlyFull({ usage, quota });
    banners.set(
      "storage",
      isWarned
        ? {
            message: `Penyimpanan hampir penuh: ${formatBytes(usage)} dari sekitar ${formatBytes(quota)}. Buat backup, lalu bersihkan lampiran yang tidak dipakai.`,
            action: {
              label: "Buka Pengaturan",
              run: () => {
                location.hash = "#/settings";
              },
            },
            dismiss: {
              label: "Nanti",
              run: () => {
                isDismissed = true;
                draw();
              },
            },
          }
        : undefined,
    );
  };

  storage.subscribe(draw);
  draw();
}

/** Di mode server, hanya tulisan yang belum terkirim yang dapat hilang bersama browser. */
const SHARED_INVITE =
  "Catatan Anda tersimpan di server. Pasang aplikasi ini agar tulisan yang belum terkirim juga lebih aman.";

export async function inviteToInstall({
  banners,
  backup: { isShared },
  install,
  storage,
  onError,
}: Pick<
  PwaDeps,
  "banners" | "backup" | "install" | "storage" | "onError"
>): Promise<void> {
  let isDismissed = await install.isInviteDismissed();

  const inviteFor = (method: InstallMethod): Banner => ({
    ...(isManualInstall(method)
      ? {
          message: isShared
            ? SHARED_INVITE
            : "Browser ini dapat menghapus data situs yang lama tidak dibuka. Pasang aplikasi ini agar datanya lebih aman.",
          action: {
            label: "Lihat caranya",
            run: () => {
              openInstallGuide(method, isShared).catch(onError);
            },
          },
        }
      : {
          message: isShared
            ? SHARED_INVITE
            : "Browser dapat menghapus data ini saat ruang perangkat menipis. Pasang aplikasi ini agar datanya lebih aman.",
          action: {
            label: "Pasang",
            run: () => {
              install.install().catch(onError);
            },
          },
        }),
    dismiss: {
      label: "Tutup",
      run: () => {
        isDismissed = true;
        draw();
        install.dismissInvite().catch(onError);
      },
    },
  });

  const draw = () => {
    const { method } = install;
    const isInvited =
      !isDismissed && shouldInviteToInstall(method, storage.status?.persisted ?? true);
    banners.set("install", isInvited ? inviteFor(method) : undefined);
  };

  storage.subscribe(draw);
  install.subscribe(() => {
    draw();
    // Browser lebih mudah memberi izin permanen kepada aplikasi yang terpasang.
    if (install.method === "installed") storage.ensurePersistent().catch(onError);
  });
  draw();
}
