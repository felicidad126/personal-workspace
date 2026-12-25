import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { newId } from "@/core/utilities";
import { chevronUpIcon, closeIcon } from "@/shared/components/icons";
import type { OptionDraft } from "../model/property-change";

export type OptionRow = OptionDraft & { key: ID };

export const optionRow = (name = "", previous?: string): OptionRow => ({
  key: newId(),
  name,
  ...(previous !== undefined && { previous }),
});

export interface OptionActions {
  /** Menambah pilihan setelah `after`, atau di akhir. */
  add: (after?: OptionRow) => void;
  rename: (option: OptionRow, name: string) => void;
  raise: (option: OptionRow) => void;
  remove: (option: OptionRow) => void;
}

export const optionFields = (
  options: readonly OptionRow[],
  problem: string | undefined,
  { add, rename, raise, remove }: OptionActions,
): TemplateResult => html`
  <fieldset class="option-fields">
    <legend>Pilihan</legend>
    <ul>
      ${repeat(
        options,
        ({ key }) => key,
        (option, index) => {
          const label = option.name.trim() || `pilihan ${index + 1}`;
          return html`
            <li>
              <input
                id="option-${option.key}"
                class="input"
                type="text"
                .value=${option.name}
                autocomplete="off"
                aria-label="Pilihan ${index + 1}"
                aria-invalid=${problem ? "true" : "false"}
                aria-describedby="property-options-hint"
                @input=${({ currentTarget }: Event) => {
                  rename(option, (currentTarget as HTMLInputElement).value);
                }}
                @keydown=${(event: KeyboardEvent) => {
                  if (event.key !== "Enter" || event.isComposing) return;
                  event.preventDefault();
                  add(option);
                }}
              />
              <button
                id="option-raise-${option.key}"
                class="icon-button"
                type="button"
                aria-disabled=${index === 0 ? "true" : nothing}
                @click=${() => {
                  if (index > 0) raise(option);
                }}
              >
                ${chevronUpIcon}<span class="visually-hidden">Naikkan ${label}</span>
              </button>
              <button
                id="option-remove-${option.key}"
                class="icon-button"
                type="button"
                @click=${() => {
                  remove(option);
                }}
              >
                ${closeIcon}<span class="visually-hidden">Hapus ${label}</span>
              </button>
            </li>
          `;
        },
      )}
    </ul>
    <p id="property-options-hint" class="field-hint" data-invalid>${problem}</p>
    <button
      class="button"
      type="button"
      @click=${() => {
        add();
      }}
    >
      Tambah pilihan
    </button>
  </fieldset>
`;
