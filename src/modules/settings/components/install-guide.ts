import { html, render, type TemplateResult } from "lit-html";
import { openDialog } from "@/shared/components/dialog";
import type { ManualInstall } from "../model/app-installer";

const STEPS: Record<ManualInstall, string> = {
  ios: "Buka menu Bagikan di browser, lalu pilih “Tambah ke Layar Utama” (Add to Home Screen).",
  macos: "Buka menu File di Safari, lalu pilih “Tambah ke Dock” (Add to Dock).",
};

/** WebKit memisahkan penyimpanan aplikasi terpasang, jadi datanya harus dipindahkan. */
export const installGuide = (
  method: ManualInstall,
  isShared: boolean,
): TemplateResult => html`
  <p>${STEPS[method]}</p>
  <p>
    Aplikasi yang terpasang menyimpan datanya sendiri, terpisah dari browser ini.
    ${
      isShared
        ? "Masuk sekali lagi di sana, lalu catatan Anda diunduh dari server."
        : "Bila sudah ada data di sini, buat backup dulu, lalu pulihkan di aplikasi yang terpasang."
    }
  </p>
`;

export async function openInstallGuide(
  method: ManualInstall,
  isShared: boolean,
): Promise<void> {
  await openDialog(
    (dialog, close) => {
      render(
        html`
          <h1>Pasang aplikasi</h1>
          ${installGuide(method, isShared)}
          <div class="dialog-actions">
            <button
              class="button"
              type="button"
              @click=${() => {
                close();
              }}
            >
              Tutup
            </button>
          </div>
        `,
        dialog,
      );
    },
    { closeOnOutsideClick: true },
  );
}
