import { createStore } from "@/core/utilities";

/** Dari yang paling penting. Hanya satu banner yang tampil pada satu waktu. */
const PRIORITY = [
  "connection",
  "sync",
  "update",
  "storage",
  "backup",
  "install",
] as const;
export type BannerKind = (typeof PRIORITY)[number];

export interface Banner {
  message: string;
  action?: { label: string; run: () => void };
  /** Menambahkan tombol untuk menutup banner ini. */
  dismiss?: { label: string; run: () => void };
}

/** Pesan tetap di atas halaman. Dapat diisi sebelum shell dipasang. */
export interface Banners {
  readonly current: Banner | undefined;
  /** `undefined` menghilangkan banner jenis itu. */
  set(kind: BannerKind, banner: Banner | undefined): void;
  subscribe(listener: () => void): () => void;
}

export function createBanners(): Banners {
  const store = createStore<Partial<Record<BannerKind, Banner | undefined>>>({});
  return {
    get current() {
      const banners = store.get();
      return PRIORITY.map((kind) => banners[kind]).find((banner) => banner !== undefined);
    },
    set(kind, banner) {
      store.set({ [kind]: banner });
    },
    subscribe: (listener) => store.subscribe(listener),
  };
}
