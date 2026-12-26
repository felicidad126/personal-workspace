import { html, nothing, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { mountView } from "@/shared/view";
import type { NoteDirectory } from "../services/note-directory";

const MAX_RESULTS = 20;

/** Pilihan selain sebuah catatan saat menentukan letak halaman. */
export const TOP_LEVEL = "top-level";

interface PickOptions {
  title: string;
  excluded: ReadonlySet<ID>;
  /** Menawarkan juga tingkat teratas. */
  hasTopLevel?: boolean;
}

/** Meminta pengguna memilih catatan yang akan ditautkan. */
export const pickPage = (
  directory: NoteDirectory,
  excludedId?: ID,
): Promise<ID | undefined> =>
  pick(directory, {
    title: "Tautkan catatan",
    excluded: new Set(excludedId === undefined ? [] : [excludedId]),
  });

/** Meminta letak baru untuk halaman `id`: ID halaman lain atau `TOP_LEVEL`. */
export async function pickParent(
  directory: NoteDirectory,
  id: ID,
): Promise<ID | undefined> {
  await directory.load();
  const within = directory.tree().descendantsOf(id);
  return pick(directory, {
    title: `Pindahkan “${directory.title(id) ?? ""}”`,
    excluded: new Set([id, ...within.map((page) => page.id)]),
    hasTopLevel: directory.tree().parentOf(id) !== undefined,
  });
}

async function pick(
  directory: NoteDirectory,
  { title: heading, excluded, hasTopLevel = false }: PickOptions,
): Promise<ID | undefined> {
  await directory.load();
  return openDialog<ID>((dialog, close) => {
    const store = createStore({ query: "" });
    const results = () =>
      directory
        .search(store.get().query)
        .filter(({ id }) => !excluded.has(id))
        .slice(0, MAX_RESULTS);

    const choice = (id: ID, title: string, path: string): TemplateResult => html`
      <li>
        <button
          class="menu-item"
          type="button"
          @click=${() => {
            close(id);
          }}
        >
          ${title}${path ? html` <span class="picker-path">di ${path}</span>` : nothing}
        </button>
      </li>
    `;

    const unmount = mountView(
      dialog,
      store,
      ({ query }) => html`
        <h1>${heading}</h1>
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
          ${hasTopLevel && !query.trim() ? choice(TOP_LEVEL, "Tingkat teratas", "") : nothing}
          ${results().map(({ id, title }) => choice(id, title, directory.pathOf(id)))}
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
