import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import {
  closeIcon,
  menuIcon,
  offlineIcon,
  searchIcon,
  sidebarIcon,
} from "@/shared/components/icons";
import { mountView, type Unmount } from "@/shared/view";
import type { Banner, Banners } from "./banners";
import type { ConnectionStatus } from "./connection";
import {
  isCurrentSection,
  NAVIGATION,
  SETTINGS_ITEM,
  type NavigationItem,
} from "./navigation";
import { focusHeading } from "./router";

export interface ShellOptions {
  banners: Banners;
  connection: ConnectionStatus;
  workspaceName: string;
  sidebarCollapsed: boolean;
  onSidebarToggle: (collapsed: boolean) => void;
  onSearch: () => void;
  /** `label` untuk ditampilkan, `keys` untuk screen reader. */
  searchShortcut: { label: string; keys: string };
  /** Bagian di bawah navigasi, di sidebar dan di drawer. `name` berbeda di setiap tempat. */
  mountPages: (root: HTMLElement, name: string) => Unmount;
}

export interface Shell {
  /** Tempat halaman dipasang. Shell tidak pernah me-render ke dalamnya. */
  outlet: HTMLElement;
  setPath(path: string): void;
}

interface ShellState {
  path: string;
  collapsed: boolean;
  banner: Banner | undefined;
  connection: string;
}

/** Batas lebar di `shell.css`; di bawahnya sidebar menjadi drawer. */
const WIDE_LAYOUT = "(min-width: 48rem)";

const navigationList = (
  path: string,
  items: readonly NavigationItem[] = NAVIGATION,
): TemplateResult => html`
  <ul class="nav-list">
    ${items.map(
      (item) => html`
        <li>
          <a
            href="#${item.path}"
            aria-current=${isCurrentSection(item, path) ? "page" : nothing}
          >
            ${item.icon} ${item.label}
          </a>
        </li>
      `,
    )}
  </ul>
`;

const bannerTemplate = ({ message, action, dismiss }: Banner): TemplateResult => html`
  <div class="banner">
    <p>${message}</p>
    <div class="button-row">
      ${
        dismiss
          ? html`<button class="button" type="button" @click=${dismiss.run}>
              ${dismiss.label}
            </button>`
          : nothing
      }
      ${
        action
          ? html`<button
              class="button"
              data-variant="primary"
              type="button"
              @click=${action.run}
            >
              ${action.label}
            </button>`
          : nothing
      }
    </div>
  </div>
`;

/** Wadahnya selalu ada agar perubahan statusnya dibacakan screen reader. */
const connectionNote = (text: string): TemplateResult => html`
  <div class="connection-note" role="status">
    ${text ? html`${offlineIcon}<span>${text}</span>` : nothing}
  </div>
`;

/** Paling banyak dua huruf, dari awal dua kata pertama. */
const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => String.fromCodePoint(word.codePointAt(0) ?? 32).trim())
    .join("")
    .toUpperCase();

/** Layout tetap di sekeliling halaman: sidebar, drawer, bilah atas, dan banner. */
export function mountShell(root: HTMLElement, options: ShellOptions): Shell {
  const store = createStore<ShellState>({
    path: "/",
    collapsed: options.sidebarCollapsed,
    banner: options.banners.current,
    connection: options.connection.text,
  });
  options.banners.subscribe(() => {
    store.set({ banner: options.banners.current });
  });
  options.connection.subscribe(() => {
    store.set({ connection: options.connection.text });
  });

  // Dibuat di luar template supaya lit-html tidak menyentuh isinya.
  const pagesIn = (name: string): HTMLElement => {
    const host = document.createElement("div");
    host.className = "page-tree";
    options.mountPages(host, name);
    return host;
  };
  const sidebarPages = pagesIn("sidebar-pages");
  const drawerPages = pagesIn("drawer-pages");

  const element = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`Elemen shell ${selector} tidak ditemukan`);
    return found;
  };
  const drawer = () => element(".drawer") as HTMLDialogElement;

  const skipToContent = (event: Event) => {
    // Hash dipakai router, jadi fokus dipindahkan tanpa mengubah URL.
    event.preventDefault();
    focusHeading(element("#content"));
  };

  const toggleSidebar = (collapsed: boolean) => {
    store.set({ collapsed });
    options.onSidebarToggle(collapsed);
    // Tombol yang baru ditekan ikut tersembunyi; pindahkan fokus ke pasangannya setelah
    // render, yang sudah lebih dulu masuk antrean frame ini.
    requestAnimationFrame(() => {
      element(collapsed ? ".sidebar-show" : ".sidebar-hide").focus();
    });
  };

  const closeDrawerFromClick = ({ target, currentTarget }: Event) => {
    // Klik pada `dialog` sendiri berarti di luar panel. Klik link menutup drawer walaupun
    // halamannya sama dan router tidak bereaksi.
    if (target === currentTarget || (target as Element).closest("a")) drawer().close();
  };

  const initials = initialsOf(options.workspaceName);

  mountView(
    root,
    store,
    ({ path, collapsed, banner, connection }) => html`
      <a class="skip-link" href="#content" @click=${skipToContent}>Langsung ke konten</a>
      <div class="shell" ?data-collapsed=${collapsed}>
        <nav class="sidebar" id="sidebar" aria-label="Utama">
          <div class="sidebar-header">
            <span class="brand-mark" aria-hidden="true">${initials}</span>
            <span class="workspace-name">${options.workspaceName}</span>
            <button
              class="icon-button sidebar-hide"
              type="button"
              aria-expanded="true"
              aria-controls="sidebar"
              @click=${() => {
                toggleSidebar(true);
              }}
            >
              ${sidebarIcon}<span class="visually-hidden">Sembunyikan sidebar</span>
            </button>
          </div>
          <button
            class="search-button"
            type="button"
            aria-haspopup="dialog"
            aria-keyshortcuts=${options.searchShortcut.keys}
            @click=${options.onSearch}
          >
            ${searchIcon} Cari
            <kbd aria-hidden="true">${options.searchShortcut.label}</kbd>
          </button>
          ${navigationList(path)} ${sidebarPages}
          <div class="sidebar-end">
            ${navigationList(path, [SETTINGS_ITEM])} ${connectionNote(connection)}
          </div>
        </nav>
        <div class="shell-main">
          <header class="topbar">
            <button
              class="icon-button drawer-open"
              type="button"
              aria-haspopup="dialog"
              @click=${() => {
                drawer().showModal();
              }}
            >
              ${menuIcon}<span class="visually-hidden">Buka menu</span>
            </button>
            <button
              class="icon-button sidebar-show"
              type="button"
              aria-expanded="false"
              aria-controls="sidebar"
              @click=${() => {
                toggleSidebar(false);
              }}
            >
              ${sidebarIcon}<span class="visually-hidden">Tampilkan sidebar</span>
            </button>
            <div class="topbar-title">
              <span class="workspace-name">${options.workspaceName}</span>
              ${connectionNote(connection)}
            </div>
            <button
              class="icon-button topbar-search"
              type="button"
              aria-haspopup="dialog"
              aria-keyshortcuts=${options.searchShortcut.keys}
              @click=${options.onSearch}
            >
              ${searchIcon}<span class="visually-hidden">Cari</span>
            </button>
          </header>
          <div role="status">${banner ? bannerTemplate(banner) : nothing}</div>
          <main id="content"></main>
        </div>
      </div>
      <dialog class="drawer" aria-label="Menu" @click=${closeDrawerFromClick}>
        <div class="drawer-panel">
          <div class="sidebar-header">
            <span class="workspace-name">${options.workspaceName}</span>
            <button
              class="icon-button"
              type="button"
              @click=${() => {
                drawer().close();
              }}
            >
              ${closeIcon}<span class="visually-hidden">Tutup menu</span>
            </button>
          </div>
          <nav aria-label="Utama">
            ${navigationList(path)} ${drawerPages}
            ${navigationList(path, [SETTINGS_ITEM])}
          </nav>
        </div>
      </dialog>
    `,
  );

  // Drawer yang tetap terbuka di layout lebar akan membuat halaman tidak dapat dipakai.
  window.matchMedia(WIDE_LAYOUT).addEventListener("change", ({ matches }) => {
    if (matches) drawer().close();
  });

  return {
    outlet: element("#content"),
    setPath(path) {
      // Halaman baru yang dibuat dari drawer dibuka tanpa klik pada tautan.
      drawer().close();
      store.set({ path });
    },
  };
}
