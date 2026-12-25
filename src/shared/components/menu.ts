import { html, nothing, render, type TemplateResult } from "lit-html";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  /** Bila diisi, item menjadi bagian dari satu pilihan tunggal. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

interface MenuButtonProps {
  /** Unik di seluruh dokumen. */
  id: string;
  /** Isi tombol. Harus memuat teks, boleh `visually-hidden`. */
  content: TemplateResult;
  className: string;
  /** Berupa fungsi bila isinya bergantung pada keadaan saat menu dibuka. */
  items: readonly MenuItem[] | (() => readonly MenuItem[]);
  title?: string;
  disabled?: boolean;
  /** Untuk tombol di dalam widget yang mengatur fokusnya sendiri dengan panah. */
  within?: "toolbar" | "grid";
}

/**
 * Tombol yang membuka daftar perintah. Browser menangani buka, tutup, dan fokus kembali.
 * Isinya baru dibuat saat dibuka, agar daftar dengan ribuan baris tetap ringan.
 */
export const menuButton = ({
  id,
  content,
  className,
  items,
  title,
  disabled = false,
  within,
}: MenuButtonProps): TemplateResult => html`
  <button
    id="${id}-trigger"
    class=${className}
    type="button"
    title=${title ?? nothing}
    popovertarget=${disabled ? nothing : id}
    aria-haspopup="menu"
    aria-disabled=${disabled ? "true" : nothing}
    ?data-toolbar-item=${within === "toolbar"}
    tabindex=${within ? -1 : 0}
    @keydown=${within === "grid" ? nothing : openWithArrow}
  >
    ${content}
  </button>
  <div
    id=${id}
    class="menu"
    popover
    role="menu"
    aria-labelledby="${id}-trigger"
    @beforetoggle=${({ newState, currentTarget }: ToggleEvent) => {
      if (newState !== "open") return;
      const current = typeof items === "function" ? items() : items;
      render(menuItems(current), currentTarget as HTMLElement);
    }}
    @toggle=${onToggle}
    @keydown=${moveFocus}
  ></div>
`;

const menuItems = (items: readonly MenuItem[]): TemplateResult => html`
  ${items.map(
    (item) => html`
      <button
        class="menu-item"
        type="button"
        role=${item.checked === undefined ? "menuitem" : "menuitemradio"}
        aria-checked=${item.checked ?? nothing}
        aria-disabled=${item.disabled ? "true" : nothing}
        ?data-danger=${item.danger}
        tabindex="-1"
        @click=${({ currentTarget }: Event) => {
          if (item.disabled) return;
          // Ditutup lebih dulu agar `onSelect` bebas memindahkan fokus.
          menuOf(currentTarget as HTMLElement).hidePopover();
          item.onSelect();
        }}
      >
        ${item.label}
      </button>
    `,
  )}
`;

const menuOf = (item: HTMLElement) => item.closest<HTMLElement>(".menu") ?? item;

const itemsOf = (menu: HTMLElement) => [
  ...menu.querySelectorAll<HTMLElement>(".menu-item"),
];

function openWithArrow(event: KeyboardEvent): void {
  if (event.key !== "ArrowDown") return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).click();
}

function onToggle(event: ToggleEvent): void {
  if (event.newState !== "open") return;
  const menu = event.currentTarget as HTMLElement;
  if (!CSS.supports("position-area", "block-end")) placeBelowTrigger(menu);
  itemsOf(menu)[0]?.focus();
}

function moveFocus(event: KeyboardEvent): void {
  const menu = event.currentTarget as HTMLElement;
  const items = itemsOf(menu);
  const index = items.indexOf(event.target as HTMLElement);
  const target = {
    ArrowDown: items[(index + 1) % items.length],
    ArrowUp: items.at(index - 1),
    Home: items[0],
    End: items.at(-1),
  }[event.key];

  if (event.key === "Tab") menu.hidePopover();
  if (!target) return;
  event.preventDefault();
  // Toolbar di sekelilingnya memakai tombol yang sama.
  event.stopPropagation();
  target.focus();
}

/** Untuk browser tanpa anchor positioning; selebihnya diatur `.menu` di CSS. */
function placeBelowTrigger(menu: HTMLElement): void {
  const trigger = menu.previousElementSibling?.getBoundingClientRect();
  if (!trigger) return;
  const { width, height } = menu.getBoundingClientRect();
  const fitsBelow = trigger.bottom + height <= window.innerHeight;
  const left = Math.min(trigger.left, window.innerWidth - width);
  menu.style.top = `${fitsBelow ? trigger.bottom : trigger.top - height}px`;
  menu.style.left = `${Math.max(0, left)}px`;
}
