import { html, type TemplateResult } from "lit-html";
import { createStore, debounce, type Store } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { closeIcon } from "@/shared/components/icons";
import { mountView } from "@/shared/view";
import type { ViewConfig } from "../model/view-config";

const SAVE_DELAY_MS = 250;

export interface ViewPanelDeps {
  /** Menyimpan sebagian pengaturan view. */
  update: (changes: Partial<ViewConfig>) => Promise<void>;
  onError: (error: unknown) => void;
}

interface ViewPanelOptions<T extends object> extends ViewPanelDeps {
  title: string;
  initial: T;
  content: (state: T, store: Store<T>) => TemplateResult;
  toChanges: (state: T) => Partial<ViewConfig>;
}

/**
 * Panel pengaturan view. Setiap perubahan langsung diterapkan pada tabel di belakangnya,
 * dan perubahan terakhir ikut disimpan saat panel ditutup.
 */
export async function openViewPanel<T extends object>({
  title,
  initial,
  content,
  toChanges,
  update,
  onError,
}: ViewPanelOptions<T>): Promise<void> {
  const store = createStore(initial);
  const save = debounce(() => {
    update(toChanges(store.get())).catch(onError);
  }, SAVE_DELAY_MS);

  await openDialog(
    (dialog, close) => {
      const unmount = mountView(
        dialog,
        store,
        (state) => html`
          <header class="panel-header">
            <h1>${title}</h1>
            <button
              class="icon-button"
              type="button"
              @click=${() => {
                close();
              }}
            >
              ${closeIcon}<span class="visually-hidden">Tutup</span>
            </button>
          </header>
          ${content(state, store)}
        `,
      );
      store.subscribe(save);
      dialog.addEventListener("close", () => {
        save.flush();
        unmount();
      });
    },
    { className: "dialog panel" },
  );
}
