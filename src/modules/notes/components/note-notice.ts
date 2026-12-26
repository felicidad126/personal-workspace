import { html, nothing, type TemplateResult } from "lit-html";
import { NotFoundError, QuotaError } from "@/core/errors";
import { describeError } from "@/shared/error-message";
import type { NoteSession } from "../services/note-session";

interface NoticeActions {
  reload: () => void;
  saveAsCopy: () => void;
}

/** Keadaan catatan yang membutuhkan keputusan pengguna. */
export function noteNotice(
  session: NoteSession,
  { reload, saveAsCopy }: NoticeActions,
): TemplateResult | typeof nothing {
  const { error } = session;
  const { status, page } = session.state;

  if (status === "conflict") {
    const isDeleted = error instanceof NotFoundError;
    return notice(
      isDeleted
        ? "Catatan ini sudah dihapus di tempat lain."
        : "Bagian yang sama di catatan ini diubah di tempat lain, jadi perubahan Anda di sini belum tersimpan.",
      html`
        ${isDeleted ? nothing : button("Pakai versi yang lain", reload)}
        ${button("Simpan versi ini sebagai catatan baru", saveAsCopy, "primary")}
      `,
    );
  }

  const isQuota = error instanceof QuotaError;
  if (status === "failed" || (status === "retrying" && isQuota)) {
    const retry = () => {
      // Kegagalannya tampil lewat status sesi.
      session.flush().catch(() => undefined);
    };
    return notice(
      isQuota
        ? describeError(error)
        : "Perubahan terakhir belum tersimpan. Biarkan halaman ini terbuka, lalu coba lagi.",
      button("Coba lagi", retry, "primary"),
    );
  }

  if (page.archived) {
    const restore = () => {
      session.edit({ archived: false });
    };
    return notice("Catatan ini ada di arsip.", button("Pulihkan", restore));
  }
  return nothing;
}

const notice = (message: string, actions: TemplateResult): TemplateResult => html`
  <div class="note-notice">
    <p>${message}</p>
    <div class="button-row">${actions}</div>
  </div>
`;

const button = (
  label: string,
  onClick: () => void,
  variant?: "primary",
): TemplateResult => html`
  <button
    class="button"
    data-variant=${variant ?? nothing}
    type="button"
    @click=${onClick}
  >
    ${label}
  </button>
`;
