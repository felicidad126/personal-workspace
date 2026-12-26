import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { describeError } from "@/shared/error-message";
import { formatDateTime } from "@/shared/format";
import { createView, mountView, type Unmount } from "@/shared/view";
import type { SyncController, SyncStatus } from "../model/sync-status";
import { askToSignIn } from "./sign-in";

interface SyncSectionDeps {
  sync: SyncController;
  onError: (error: unknown) => void;
}

function describe({ phase, pending }: SyncStatus): [label: string, text: string] {
  const waiting =
    pending > 0
      ? `${pending} perubahan menunggu dan akan dikirim otomatis.`
      : "Data di perangkat ini tetap dapat dipakai.";
  switch (phase) {
    case "synced":
      return ["Tersinkron", "Semua perubahan di perangkat ini sudah ada di server."];
    case "syncing":
      return [
        "Menyinkronkan",
        pending > 0 ? `${pending} perubahan sedang dikirim.` : "Memeriksa perubahan.",
      ];
    case "offline":
      return ["Tidak tersambung", waiting];
    case "signed-out":
      return ["Sudah keluar", "Masuk lagi untuk melanjutkan sinkronisasi."];
    case "outdated":
      return ["Versi berbeda", "Muat ulang halaman untuk memakai versi yang sama."];
    case "failed":
      return ["Gagal, akan dicoba lagi", waiting];
  }
}

const details = (status: SyncStatus): TemplateResult => {
  const [label, text] = describe(status);
  const { rejected, lastSyncedAt, lastBackupAt } = status;
  return html`
    <dl class="details">
      <div>
        <dt>Status</dt>
        <dd>
          <strong>${label}</strong>
          <p>${text}</p>
          ${
            rejected > 0
              ? html`<p>
                  ${rejected} data ditolak server, jadi hanya ada di perangkat ini.
                </p>`
              : nothing
          }
        </dd>
      </div>
      <div>
        <dt>Terakhir tersinkron</dt>
        <dd>
          ${lastSyncedAt === undefined ? "Belum pernah" : formatDateTime(lastSyncedAt)}
        </dd>
      </div>
      <div>
        <dt>Backup otomatis di server</dt>
        <dd>
          ${lastBackupAt === undefined ? "Belum ada" : formatDateTime(lastBackupAt)}
        </dd>
      </div>
    </dl>
  `;
};

/** Keadaan sinkronisasi, serta masuk dan keluar dari server. */
export function mountSyncSection(
  root: HTMLElement,
  { sync, onError }: SyncSectionDeps,
): Unmount {
  const store = createStore({ status: sync.status, isBusy: false, result: "" });
  const unsubscribe = sync.subscribe(() => {
    store.set({ status: sync.status });
  });

  const syncNow = async () => {
    store.set({ isBusy: true, result: "" });
    try {
      await sync.syncNow();
      store.set({ result: "Selesai. Data di sini sama dengan data di server." });
    } catch (error) {
      store.set({ result: describeError(error) });
    } finally {
      store.set({ isBusy: false });
    }
  };

  const unmount = mountView(
    root,
    store,
    ({ status, isBusy, result }) => html`
      <h2>Sinkronisasi</h2>
      ${details(status)}
      <div class="field">
        <div class="button-row">
          ${
            status.phase === "signed-out"
              ? html`<button
                  class="button"
                  data-variant="primary"
                  type="button"
                  @click=${() => {
                    askToSignIn((password) => sync.signIn(password)).catch(onError);
                  }}
                >
                  Masuk lagi
                </button>`
              : html`
                  <button
                    class="button"
                    type="button"
                    aria-disabled=${isBusy ? "true" : nothing}
                    @click=${() => {
                      if (!isBusy) void syncNow();
                    }}
                  >
                    Sinkronkan sekarang
                  </button>
                  <button
                    class="button"
                    type="button"
                    @click=${() => {
                      confirmSignOut(sync).catch(onError);
                    }}
                  >
                    Keluar dari server…
                  </button>
                `
          }
        </div>
        <p class="field-hint" role="status">${result}</p>
      </div>
    `,
  );
  return () => {
    unsubscribe();
    unmount();
  };
}

/** Data di perangkat ini hanya dihapus bila diminta. */
async function confirmSignOut(sync: SyncController): Promise<void> {
  const store = createStore({ removeData: false, isBusy: false, problem: "" });
  let unmount: (() => void) | undefined;
  const isRemoved = await openDialog<boolean>((dialog, close) => {
    const signOut = async () => {
      const { removeData, isBusy } = store.get();
      if (isBusy) return;
      store.set({ isBusy: true, problem: "" });
      try {
        await sync.signOut({ removeData });
        close(removeData);
      } catch (error) {
        store.set({ isBusy: false, problem: describeError(error) });
      }
    };
    const view = createView(
      dialog,
      store,
      ({ removeData, isBusy, problem }) => html`
        <h1>Keluar dari server?</h1>
        <p>Perubahan di perangkat ini tidak lagi dikirim sampai Anda masuk lagi.</p>
        <label class="checkbox">
          <input
            type="checkbox"
            .checked=${removeData}
            @change=${({ currentTarget }: Event) => {
              store.set({ removeData: (currentTarget as HTMLInputElement).checked });
            }}
          />
          Hapus juga semua data dari perangkat ini
        </label>
        ${
          removeData && sync.status.pending > 0
            ? html`<p class="field-hint" data-invalid>
                ${sync.status.pending} perubahan yang belum terkirim akan hilang.
              </p>`
            : nothing
        }
        <p class="field-hint" data-invalid role="alert">${problem}</p>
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
            aria-disabled=${isBusy ? "true" : nothing}
            @click=${() => void signOut()}
          >
            ${removeData ? "Keluar dan hapus" : "Keluar"}
          </button>
        </div>
      `,
    );
    unmount = view.unmount;
  }).finally(() => unmount?.());
  if (isRemoved) location.reload();
}
