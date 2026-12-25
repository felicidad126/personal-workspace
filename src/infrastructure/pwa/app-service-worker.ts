import { createStore, systemClock, type Clock } from "@/core/utilities";
import type {
  OfflineAccess,
  OfflineStatus,
} from "@/modules/settings/model/offline-access";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Service worker yang menyimpan file aplikasi agar dapat dibuka tanpa internet. Versi baru
 * diunduh di latar belakang, lalu menunggu sampai `activateUpdate` dipanggil.
 */
export class AppServiceWorker implements OfflineAccess {
  /** Tidak tersedia di luar secure context. */
  readonly #container = (navigator as { serviceWorker?: ServiceWorkerContainer })
    .serviceWorker;
  readonly #state = createStore<{ status: OfflineStatus; hasUpdate: boolean }>({
    // Halaman yang dilayani worker sudah pasti tersimpan seluruhnya.
    status: this.#container?.controller ? "ready" : "unavailable",
    hasUpdate: false,
  });
  #registration: ServiceWorkerRegistration | undefined;

  get status(): OfflineStatus {
    return this.#state.get().status;
  }

  /** Versi baru sudah diunduh dan menunggu diaktifkan. */
  get hasUpdate(): boolean {
    return this.#state.get().hasUpdate;
  }

  subscribe(listener: () => void): () => void {
    return this.#state.subscribe(listener);
  }

  /**
   * `onReplaced` dipanggil setelah versi baru aktif, juga bila tab lain yang mengaktifkannya.
   * File versi lama sudah dihapus saat itu, jadi halaman perlu dimuat ulang.
   */
  async start(onReplaced: () => void, clock: Clock = systemClock): Promise<void> {
    const container = this.#container;
    if (!container) return;

    let isFirstInstall = !(await container.getRegistration())?.active;
    container.addEventListener("controllerchange", () => {
      // Pada kunjungan pertama, worker mengambil alih halaman tanpa mengganti versi apa pun.
      if (isFirstInstall) isFirstInstall = false;
      else onReplaced();
    });

    await container.register("./sw.js");
    const registration = await container.getRegistration();
    if (!registration) return;
    this.#registration = registration;
    this.#follow(registration);

    let lastCheck = clock();
    document.addEventListener("visibilitychange", () => {
      // Browser memeriksa versi baru saat halaman dimuat, tetapi aplikasi ini dapat terbuka
      // berhari-hari tanpa pernah dimuat ulang.
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (clock() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
      lastCheck = clock();
      // Kegagalan berarti server sedang tidak terjangkau; dicoba lagi pada kesempatan berikutnya.
      registration.update().catch(() => undefined);
    });
  }

  activateUpdate(): void {
    this.#registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
  }

  #follow(registration: ServiceWorkerRegistration): void {
    const refresh = () => {
      const { active, waiting, installing } = registration;
      this.#state.set({
        status: active ? "ready" : (waiting ?? installing) ? "preparing" : "unavailable",
        // Pada pemasangan pertama worker juga singgah di `waiting`, tetapi langsung aktif.
        hasUpdate: active !== null && waiting !== null,
      });
    };
    const track = (worker: ServiceWorker | null) => {
      worker?.addEventListener("statechange", refresh);
    };
    track(registration.installing);
    track(registration.waiting);
    registration.addEventListener("updatefound", () => {
      track(registration.installing);
      refresh();
    });
    refresh();
  }
}
