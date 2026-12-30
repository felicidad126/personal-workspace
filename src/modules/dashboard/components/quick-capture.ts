import { html, nothing, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import type { NoteService } from "@/modules/notes";
import type { TaskService } from "@/modules/tasks";
import { plusIcon } from "@/shared/components/icons";

export interface Captured {
  kind: "task" | "note";
  id: ID;
  title: string;
}

interface QuickCaptureDeps {
  tasks: TaskService;
  notes: NoteService;
  /** Dipanggil dengan `undefined` saat penyimpanan dimulai. */
  onCapture: (captured: Captured | undefined) => void;
  openTask: (id: ID) => void;
  onError: (error: unknown) => void;
}

/** Satu isian untuk mencatat tugas atau catatan tanpa meninggalkan halaman. */
export function createQuickCapture(
  deps: QuickCaptureDeps,
): (captured: Captured | undefined) => TemplateResult {
  const { tasks, notes, onCapture, openTask, onError } = deps;

  const capture = async (form: HTMLFormElement | null, kind: Captured["kind"]) => {
    const input = form?.querySelector("input");
    if (!input) return;
    const title = input.value.trim();
    // Isian siap untuk hal berikutnya, juga setelah tombol yang diklik.
    input.focus();
    if (!title) return;
    input.value = "";
    onCapture(undefined);
    try {
      const { id } = await (kind === "task" ? tasks : notes).create({ title });
      onCapture({ kind, id, title });
    } catch (error) {
      input.value ||= title;
      onError(error);
    }
  };

  const openAction = ({ kind, id }: Captured) =>
    kind === "note"
      ? html`<a href="#/notes/${id}">Buka catatan</a>`
      : html`
          <button
            id="capture-open"
            class="button"
            type="button"
            @click=${() => {
              openTask(id);
            }}
          >
            Isi tenggat
          </button>
        `;

  return (captured) => html`
    <form
      class="quick-capture"
      @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        void capture(event.currentTarget as HTMLFormElement, "task");
      }}
    >
      <div class="capture-bar card">
        <label class="capture-field">
          <span class="visually-hidden">Tangkap cepat</span>
          ${plusIcon}
          <input
            id="capture-title"
            type="text"
            maxlength="500"
            placeholder="Tulis tugas atau judul catatan"
            autocomplete="off"
            enterkeyhint="done"
          />
        </label>
        <div class="button-row">
          <button class="button" data-variant="primary" type="submit">
            Tambah tugas
          </button>
          <button
            class="button"
            type="button"
            @click=${({ currentTarget }: Event) => {
              void capture((currentTarget as HTMLButtonElement).form, "note");
            }}
          >
            Simpan catatan
          </button>
        </div>
      </div>
      <div class="capture-result">
        <p role="status">${captured ? describe(captured) : nothing}</p>
        ${captured ? openAction(captured) : nothing}
      </div>
    </form>
  `;
}

const describe = ({ kind, title }: Captured): string =>
  kind === "task" ? `Tugas “${title}” ditambahkan.` : `Catatan “${title}” disimpan.`;
