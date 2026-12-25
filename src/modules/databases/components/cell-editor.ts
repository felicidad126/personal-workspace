import { html, nothing, type TemplateResult } from "lit-html";
import { live } from "lit-html/directives/live.js";
import type { ID } from "@/core/types";
import { parseInput, type ParsedInput } from "../model/property-value";
import type { DatabaseProperty } from "../model/workspace-database";

/** Sel yang sedang diedit. `text` adalah isi awal kolomnya; ketikan dibaca dari kolom itu. */
export interface EditingCell {
  rowId: ID;
  property: DatabaseProperty;
  text: string;
  problem?: string;
}

type EditorElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export const EDITOR_ID = "cell-editor";
const PROBLEM_ID = "cell-problem";

export const findEditor = (root: ParentNode): EditorElement | null =>
  root.querySelector<EditorElement>(`#${EDITOR_ID}`);

/** Tanggal yang baru terisi sebagian terbaca kosong, padahal bukan itu maksud pengguna. */
export const readEditor = (
  { value, validity }: EditorElement,
  property: DatabaseProperty,
): ParsedInput => parseInput(property, validity.badInput ? "?" : value);

/** Fokus dengan kursor di akhir, siap melanjutkan isi yang ada. */
export function focusEditor(editor: EditorElement, opensPicker: boolean): void {
  editor.focus();
  if (editor instanceof HTMLTextAreaElement || editor.type === "text") {
    (editor as HTMLInputElement).setSelectionRange(-1, -1);
  } else if (opensPicker && editor instanceof HTMLSelectElement) {
    try {
      editor.showPicker();
    } catch {
      // Browser menolak tanpa interaksi pengguna; kolomnya tetap dapat dipakai.
    }
  }
}

export const cellEditor = ({
  property,
  text,
  problem,
}: EditingCell): TemplateResult => html`
  ${control(property, text, problem !== undefined)}
  <p id=${PROBLEM_ID} class="field-hint" role="alert" data-invalid>${problem}</p>
`;

const control = (
  { name, type, options = [] }: DatabaseProperty,
  text: string,
  isInvalid: boolean,
): TemplateResult => {
  const invalid = isInvalid ? "true" : "false";
  const describedBy = isInvalid ? PROBLEM_ID : nothing;
  if (type === "text") {
    return html`
      <textarea
        id=${EDITOR_ID}
        class="input"
        rows="1"
        aria-label=${name}
        aria-invalid=${invalid}
        aria-describedby=${describedBy}
        .value=${text}
      ></textarea>
    `;
  }
  if (type === "select") {
    return html`
      <select id=${EDITOR_ID} class="input" aria-label=${name}>
        ${["", ...options].map(
          (option) => html`
            <option value=${option} .selected=${live(option === text)}>
              ${option || "(kosong)"}
            </option>
          `,
        )}
      </select>
    `;
  }
  return html`
    <input
      id=${EDITOR_ID}
      class="input"
      type=${type === "date" ? "date" : "text"}
      inputmode=${type === "number" ? "decimal" : type === "url" ? "url" : nothing}
      max=${type === "date" ? "9999-12-31" : nothing}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      aria-label=${name}
      aria-invalid=${invalid}
      aria-describedby=${describedBy}
      .value=${text}
    />
  `;
};
