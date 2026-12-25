import { createStore } from "@/core/utilities";
import type {
  AppInstaller,
  InstallMethod,
  ManualInstall,
} from "@/modules/settings/model/app-installer";

/** Hanya ada di browser berbasis Chromium, jadi belum dikenal TypeScript. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

/** Semua browser di iOS memakai WebKit dan memasang aplikasi dengan cara yang sama. */
export function detectManualInstall({
  vendor,
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, "vendor" | "userAgent" | "maxTouchPoints">):
  ManualInstall | undefined {
  if (!vendor.startsWith("Apple")) return undefined;
  // iPadOS menyamar sebagai Mac, tetapi Mac tidak memiliki layar sentuh.
  return /iPhone|iPad|iPod/.test(userAgent) || maxTouchPoints > 1 ? "ios" : "macos";
}

const isStandalone = (): boolean =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;

/** Buat seawal mungkin: browser menawarkan pemasangan satu kali saja per pemuatan halaman. */
export class BrowserAppInstaller implements AppInstaller {
  readonly #manual = detectManualInstall(navigator);
  readonly #state = createStore<{
    isInstalled: boolean;
    offer: BeforeInstallPromptEvent | undefined;
  }>({ isInstalled: isStandalone(), offer: undefined });

  constructor() {
    window.addEventListener("beforeinstallprompt", (event) => {
      // Ajakannya ditampilkan aplikasi ini, bukan browser.
      event.preventDefault();
      this.#state.set({ offer: event as BeforeInstallPromptEvent });
    });
    window.addEventListener("appinstalled", () => {
      this.#state.set({ isInstalled: true, offer: undefined });
    });
  }

  get method(): InstallMethod {
    const { isInstalled, offer } = this.#state.get();
    if (isInstalled) return "installed";
    return this.#manual ?? (offer ? "prompt" : "unavailable");
  }

  async prompt(): Promise<void> {
    const { offer } = this.#state.get();
    // Satu tawaran hanya dapat dipakai sekali; browser mengirim yang baru bila perlu.
    this.#state.set({ offer: undefined });
    await offer?.prompt();
  }

  subscribe(listener: () => void): () => void {
    return this.#state.subscribe(listener);
  }
}
