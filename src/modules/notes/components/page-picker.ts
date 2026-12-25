import { html } from "lit-html";
import type { ID } from "@/core/types";
import type { DomainEvent, EventBus } from "@/core/events";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { mountView } from "@/shared/view";
import { NoteDirectory } from "../services/note-directory";
import type { NoteService } from "../services/note-service";

const MAX_RESULTS = 20;

/** Meminta pengguna memilih catatan yang akan ditautkan. */
export function pickPage(
  directory: NoteDirectory,
  excludedId?: ID,
): Promise<ID | undefined> {
  return openDialog<ID>((dialog, close) => {
    const store = createStore({ query: "" });
    const results = () =>
      directory
        .search(store.get().query)
        .filter(({ id }) => id !== excludedId)
        .slice(0, MAX_RESULTS);

    const unmount = mountView(
      dialog,
      store,
      () => html`
        <h1>Tautkan catatan</h1>
        <form
          @submit=${(event: Event) => {
            event.preventDefault();
            const [first] = results();
            if (first) close(first.id);
          }}
        >
          <label class="field">
            <span>Cari judul</span>
            <input
              class="input"
              type="search"
              autocomplete="off"
              autofocus
              @input=${({ currentTarget }: Event) => {
                store.set({ query: (currentTarget as HTMLInputElement).value });
              }}
            />
          </label>
        </form>
        <ul class="picker-list" aria-label="Hasil">
          ${results().map(
            ({ id, title }) => html`
              <li>
                <button
                  class="menu-item"
                  type="button"
                  @click=${() => {
                    close(id);
                  }}
                >
                  ${title}
                </button>
              </li>
            `,
          )}
        </ul>
        <p role="status" class="field-hint">
          ${results().length === 0 ? "Tidak ada catatan yang cocok." : ""}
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
        </div>
      `,
    );
    dialog.addEventListener("close", unmount);
  });
}

/** Untuk halaman yang tidak memegang `NoteDirectory` sendiri. */
export async function pickNote(
  notes: NoteService,
  events: EventBus<DomainEvent>,
  onError: (error: unknown) => void,
): Promise<ID | undefined> {
  const directory = new NoteDirectory(notes, events, onError);
  try {
    await directory.load();
    return await pickPage(directory);
  } finally {
    directory.dispose();
  }
}
