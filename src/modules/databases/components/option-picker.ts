import { html, render } from "lit-html";
import { openDialog } from "@/shared/components/dialog";
import type { DatabaseProperty } from "../model/workspace-database";

/** Memilih beberapa pilihan sekaligus. Hasilnya mengikuti urutan pilihan di kolom. */
export const pickOptions = (
  { name, options = [] }: DatabaseProperty,
  selected: readonly string[],
): Promise<string[] | undefined> =>
  openDialog<string[]>((dialog, close) => {
    render(
      html`
        <h1>${name}</h1>
        <form
          @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget as HTMLFormElement);
            close(options.filter((option) => data.getAll("option").includes(option)));
          }}
        >
          <fieldset class="radio-group option-group">
            <legend class="visually-hidden">Pilihan</legend>
            ${options.map(
              (option, index) => html`
                <label>
                  <input
                    type="checkbox"
                    name="option"
                    value=${option}
                    ?checked=${selected.includes(option)}
                    ?autofocus=${index === 0}
                  />
                  ${option}
                </label>
              `,
            )}
          </fieldset>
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
            <button class="button" data-variant="primary" type="submit">
              Simpan pilihan
            </button>
          </div>
        </form>
      `,
      dialog,
    );
  });
