import type { Unmount } from "@/shared/view";

export type RouteParams = Record<string, string>;

export interface Route {
  /** Segmen berawalan `:` menjadi parameter, misalnya `/notes/:id`. */
  path: string;
  title: string;
  mount: (outlet: HTMLElement, params: RouteParams) => Unmount;
}

export interface RouterOptions {
  outlet: HTMLElement;
  routes: readonly Route[];
  /** Ditampilkan bila tidak ada route yang cocok. */
  fallback: Omit<Route, "path">;
  /**
   * Ditunggu sebelum halaman lama dilepas, misalnya untuk menyimpan perubahan tertunda.
   * Kegagalannya dilaporkan tetapi tidak menahan navigasi.
   */
  beforeLeave?: () => Promise<void>;
  onNavigate: (path: string, title: string) => void;
  onError: (error: unknown) => void;
}

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/**
 * Path dari hash URL, selalu berawalan `/` dan tanpa garis miring di akhir. Bagian setelah
 * `?` milik halamannya, dan perubahannya tidak memasang ulang halaman.
 */
export const pathFromHash = (hash: string): string =>
  `/${segmentsOf(hash.replace(/^#/, "").replace(/\?.*$/, "")).join("/")}`;

export function matchRoute(
  routes: readonly Route[],
  path: string,
): { route: Route; params: RouteParams } | undefined {
  const actual = segmentsOf(path);
  for (const route of routes) {
    const expected = segmentsOf(route.path);
    if (expected.length !== actual.length) continue;

    const params: RouteParams = {};
    const matches = expected.every((segment, index) => {
      const value = actual[index] ?? "";
      if (!segment.startsWith(":")) return segment === value;
      params[segment.slice(1)] = value;
      return true;
    });
    if (matches) return { route, params };
  }
  return undefined;
}

/** Router berbasis hash. Mengembalikan fungsi untuk menghentikannya. */
export function startRouter(options: RouterOptions): Unmount {
  const { outlet, routes, fallback, beforeLeave, onNavigate, onError } = options;
  let current: { path: string; unmount: Unmount } | undefined;
  let latestNavigation = 0;

  const navigate = async () => {
    const navigation = ++latestNavigation;
    const path = pathFromHash(location.hash);
    if (path === current?.path) return;

    const isFirst = !current;
    if (!isFirst) {
      try {
        await beforeLeave?.();
      } catch (error) {
        onError(error);
      }
      // Pengguna sudah berpindah lagi selama menunggu; navigasi terakhir yang berlaku.
      if (navigation !== latestNavigation) return;
    }

    current?.unmount();
    const match = matchRoute(routes, path);
    const { title, mount } = match?.route ?? fallback;
    current = { path, unmount: mount(outlet, match?.params ?? {}) };
    onNavigate(path, title);

    // Saat pertama dibuka, posisi awal dokumen sudah benar untuk screen reader.
    if (!isFirst) {
      window.scrollTo(0, 0);
      focusHeading(outlet);
    }
  };

  const listener = () => void navigate();
  window.addEventListener("hashchange", listener);
  listener();

  return () => {
    window.removeEventListener("hashchange", listener);
    latestNavigation += 1;
    current?.unmount();
    current = undefined;
  };
}

export function focusHeading(outlet: HTMLElement): void {
  outlet.querySelector("h1")?.focus();
}
