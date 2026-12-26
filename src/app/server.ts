import type { DomainEvent, EventBus } from "@/core/events";
import type { Database } from "@/infrastructure/database/db";
import { SyncApi } from "@/infrastructure/sync/sync-api";
import { WorkspaceSync } from "@/infrastructure/sync/workspace-sync";
import {
  askToSignIn,
  joinServer,
  mountSyncSection,
  type SyncController,
} from "@/modules/sync";
import type { Unmount } from "@/shared/view";
import type { Banner, Banners } from "./banners";
import type { ConnectionStatus } from "./connection";
import { openWorkspace } from "./data-services";
import type { ServerLink } from "./services";

const USER_STORES = ["pages", "tasks", "projects", "databases"] as const;

interface StartOptions {
  events: EventBus<DomainEvent>;
  banners: Banners;
  notify: (message: string) => void;
  /** Dipanggil sekali, setelah data di perangkat ini lengkap. */
  onFirstSync: () => void;
}

export interface ServerConnection extends ServerLink {
  /** Pengganti koneksi database, agar perubahan di aplikasi ikut terkirim. */
  db: Database;
  connection: ConnectionStatus;
  mountSection: (root: HTMLElement) => Unmount;
  start: (options: StartOptions) => void;
}

/**
 * Menghubungkan perangkat ini dengan server yang menyajikan aplikasi ini. Pada pemakaian
 * pertama, pengguna masuk lebih dulu dan datanya diunduh; sesudahnya aplikasi langsung
 * terbuka dengan data di perangkat.
 */
export async function connectServer(
  root: HTMLElement,
  db: Database,
  onError: (error: unknown) => void,
): Promise<ServerConnection> {
  const sync = await WorkspaceSync.open({
    db,
    api: new SyncApi(location.origin),
    onError,
  });
  if (!sync.hasJoined) {
    // Data dari server memerlukan workspace sebagai pemiliknya.
    await openWorkspace(db);
    const counts = await Promise.all(USER_STORES.map((store) => db.count(store)));
    await joinServer(root, {
      hasLocalData: counts.some((count) => count > 0),
      isSignedIn: () => sync.isSignedIn(),
      signIn: (password) => sync.signIn(password),
      join: (onProgress) => sync.join(onProgress),
    });
  }

  return {
    db: sync.db,
    attachmentStore: sync.attachments,
    // Catatan yang memakai lampiran itu bisa belum sampai di perangkat ini.
    beforeCleanup: () => sync.syncNow(),
    downloadFiles: () => sync.downloadFiles(),
    connection: {
      get text() {
        return describeStatus(sync);
      },
      subscribe: (listener) => sync.subscribe(listener),
    },
    mountSection: (section) => mountSyncSection(section, { sync, onError }),
    start({ events, banners, notify, onFirstSync }) {
      sync.connect({
        onEvent: (event) => {
          events.publish(event);
        },
        onCopies: (titles) => {
          notify(describeCopies(titles));
        },
      });
      let isFirst = true;
      sync.subscribe(() => {
        banners.set("sync", bannerFor(sync, onError));
        if (isFirst && sync.status.phase === "synced") {
          isFirst = false;
          onFirstSync();
        }
      });
      sync.start();
    },
  };
}

function describeStatus({ status: { phase, pending } }: SyncController): string {
  if (phase === "failed") return "Sinkronisasi gagal, akan dicoba lagi";
  if (phase !== "offline") return "";
  return pending > 0
    ? `Tidak tersambung ke server, ${pending} perubahan menunggu`
    : "Tidak tersambung ke server, semua tetap berfungsi";
}

const describeCopies = (titles: readonly string[]): string =>
  titles.length === 1
    ? `Satu catatan diubah di dua perangkat di bagian yang sama. Versi dari perangkat ini disimpan sebagai “${titles[0] ?? ""}”.`
    : `${titles.length} catatan diubah di dua perangkat di bagian yang sama. Versi dari perangkat ini disimpan dengan judul berakhiran “(versi lain)”.`;

function bannerFor(
  sync: SyncController,
  onError: (error: unknown) => void,
): Banner | undefined {
  switch (sync.status.phase) {
    case "signed-out":
      return {
        message:
          "Perangkat ini sudah keluar dari server, jadi perubahan tidak lagi disinkronkan.",
        action: {
          label: "Masuk lagi",
          run: () => {
            askToSignIn((password) => sync.signIn(password)).catch(onError);
          },
        },
      };
    case "outdated":
      return {
        message:
          "Versi aplikasi ini berbeda dengan versi server, jadi perubahan belum disinkronkan.",
        action: {
          label: "Muat ulang",
          run: () => {
            location.reload();
          },
        },
      };
    default:
      return undefined;
  }
}
