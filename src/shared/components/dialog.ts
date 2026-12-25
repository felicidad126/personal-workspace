import { html, nothing, render, type TemplateResult } from "lit-html";

interface DialogOptions {
  className?: string;
  /**
   * Dipanggil saat pengguna meminta menutup lewat Escape atau berpindah halaman,
   * menggantikan penutupan langsung. Untuk dialog yang masih harus menyimpan atau bertanya.
   */
  onCloseRequest?: () => void;
  /**
   * Untuk dialog tanpa isian yang bisa hilang. Belum didukung semua browser, jadi dialognya
   * tetap harus memiliki tombol tutup.
   */
  closeOnOutsideClick?: boolean;
}

let dialogCount = 0;

/**
 * Membuka dialog modal dan menunggu sampai ditutup. `mount` mengisi dialog, termasuk satu
 * `h1` sebagai namanya. Hasilnya `undefined` bila pengguna membatalkan, termasuk dengan
 * Escape atau berpindah halaman. Browser mengembalikan fokus ke elemen semula.
 */
export function openDialog<T>(
  mount: (dialog: HTMLDialogElement, close: (result?: T) => void) => void,
  { className = "dialog", onCloseRequest, closeOnOutsideClick }: DialogOptions = {},
): Promise<T | undefined> {
  const dialog = document.createElement("dialog");
  dialog.className = className;
  if (closeOnOutsideClick) dialog.setAttribute("closedby", "any");
  document.body.append(dialog);
  if (onCloseRequest) {
    dialog.addEventListener("cancel", (event) => {
      // Pemilih file dan dialog lain di dalamnya juga menerbitkan `cancel`.
      if (event.target !== dialog) return;
      event.preventDefault();
      onCloseRequest();
    });
  }

  return new Promise((resolve) => {
    const close = (result?: T) => {
      // Tidak menunggu event `close` yang tertunda: fokus sudah kembali ke editor, dan
      // ketikan berikutnya tidak boleh mendahului hasil dialog.
      resolve(result);
      dialog.close();
    };
    const onNavigate = () => {
      if (onCloseRequest) onCloseRequest();
      else close();
    };
    window.addEventListener("hashchange", onNavigate);
    dialog.addEventListener("close", () => {
      window.removeEventListener("hashchange", onNavigate);
      dialog.remove();
      resolve(undefined);
      // Elemen semula bisa sudah hilang, misalnya karena halamannya berganti.
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>("main h1")?.focus();
      }
    });
    mount(dialog, close);
    const heading = dialog.querySelector("h1");
    if (heading) {
      heading.id = `dialog-title-${++dialogCount}`;
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.showModal();
  });
}

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
}

/** Meminta persetujuan untuk tindakan yang tidak dapat dibatalkan. */
export async function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const confirmed = await openDialog<true>((dialog, close) => {
    render(
      html`
        <h1>${options.title}</h1>
        <p>${options.message}</p>
        <div class="dialog-actions">
          <button
            class="button"
            type="button"
            autofocus
            @click=${() => {
              close();
            }}
          >
            Batal
          </button>
          <button
            class="button"
            data-variant="danger"
            type="button"
            @click=${() => {
              close(true);
            }}
          >
            ${options.confirmLabel}
          </button>
        </div>
      `,
      dialog,
    );
  });
  return confirmed ?? false;
}

interface AskTextOptions {
  title: string;
  label: string;
  value: string;
  confirmLabel: string;
  hint?: string;
  /** Mengembalikan pesan bila nilainya belum dapat diterima. */
  validate?: (value: string) => string | undefined;
}

/** Meminta satu nilai teks. */
export function askText(options: AskTextOptions): Promise<string | undefined> {
  return openDialog<string>((dialog, close) => {
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      const value = dialog.querySelector("input")?.value ?? "";
      const problem = options.validate?.(value);
      if (problem === undefined) close(value);
      else {
        draw(problem);
        dialog.querySelector("input")?.focus();
      }
    };
    const draw = (problem?: string) => {
      render(askTextTemplate(options, problem, submit, close), dialog);
    };
    draw();
  });
}

const askTextTemplate = (
  { title, label, value, hint, confirmLabel }: AskTextOptions,
  problem: string | undefined,
  onSubmit: (event: SubmitEvent) => void,
  close: () => void,
): TemplateResult => html`
  <h1>${title}</h1>
  <form novalidate @submit=${onSubmit}>
    <label class="field">
      <span>${label}</span>
      <input
        class="input"
        type="text"
        value=${value}
        autofocus
        autocomplete="off"
        aria-invalid=${problem ? "true" : nothing}
        aria-describedby="dialog-hint"
      />
    </label>
    <p id="dialog-hint" class="field-hint" ?data-invalid=${problem !== undefined}>
      ${problem ?? hint}
    </p>
    <div class="dialog-actions">
      <button
        class="button"
        type="button"
        @click=${() => {
          close();
        }}
      >
        Batal
      </button>
      <button class="button" data-variant="primary" type="submit">${confirmLabel}</button>
    </div>
  </form>
`;
