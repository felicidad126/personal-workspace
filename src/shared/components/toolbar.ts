import { html, nothing, type TemplateResult } from "lit-html";

interface ToolbarProps {
  label: string;
  className: string;
  content: TemplateResult;
  onEscape: () => void;
}

/**
 * Satu perhentian Tab untuk sekelompok kontrol; panah kiri dan kanan berpindah di dalamnya.
 * Klik tidak memindahkan fokus, sehingga pilihan di editor tetap ada.
 */
export const toolbar = ({
  label,
  className,
  content,
  onEscape,
}: ToolbarProps): TemplateResult => html`
  <div
    class=${className}
    role="toolbar"
    aria-label=${label}
    @focusin=${rememberFocus}
    @keydown=${(event: KeyboardEvent) => {
      if (event.key !== "Escape") moveFocus(event);
      // Escape di dalam menu hanya menutup menunya; fokus kembali ke tombol pembukanya.
      else if (!(event.target as Element).closest(".menu")) onEscape();
    }}
    @mousedown=${(event: Event) => {
      event.preventDefault();
    }}
  >
    ${content}
  </div>
`;

interface ToolbarButtonProps {
  label: string;
  icon: TemplateResult;
  onClick: () => void;
  /** Bila diisi, tombol adalah sakelar. */
  pressed?: boolean;
  disabled?: boolean;
  /** Tepat satu tombol per toolbar: tempat fokus masuk pertama kali. */
  isEntry?: boolean;
}

export const toolbarButton = ({
  label,
  icon,
  onClick,
  pressed,
  disabled = false,
  isEntry = false,
}: ToolbarButtonProps): TemplateResult => html`
  <button
    class="toolbar-button"
    type="button"
    title=${label}
    aria-label=${label}
    aria-pressed=${pressed ?? nothing}
    aria-disabled=${disabled ? "true" : nothing}
    data-toolbar-item
    tabindex=${isEntry ? 0 : -1}
    @click=${() => {
      if (!disabled) onClick();
    }}
  >
    ${icon}
  </button>
`;

const itemsOf = (toolbar: HTMLElement) => [
  ...toolbar.querySelectorAll<HTMLElement>("[data-toolbar-item]"),
];

/** Memindahkan fokus ke toolbar, ke kontrol yang terakhir dipakai. */
export function focusToolbar(toolbar: HTMLElement): void {
  itemsOf(toolbar)
    .find((item) => item.tabIndex === 0)
    ?.focus();
}

function rememberFocus({ currentTarget, target }: FocusEvent): void {
  const items = itemsOf(currentTarget as HTMLElement);
  if (!items.includes(target as HTMLElement)) return;
  for (const item of items) item.tabIndex = item === target ? 0 : -1;
}

function moveFocus(event: KeyboardEvent): void {
  const items = itemsOf(event.currentTarget as HTMLElement);
  const index = items.indexOf(event.target as HTMLElement);
  if (index === -1) return;
  const target = {
    ArrowRight: items[(index + 1) % items.length],
    ArrowLeft: items.at(index - 1),
    Home: items[0],
    End: items.at(-1),
  }[event.key];
  if (!target) return;
  event.preventDefault();
  target.focus();
}
