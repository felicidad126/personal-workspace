import { html, nothing, type TemplateResult } from "lit-html";

/** `value` dari 0 sampai 1, atau `undefined` bila besarnya pekerjaan belum diketahui. */
export const progressBar = (
  label: string,
  value: number | undefined,
): TemplateResult => html`
  <label class="field">
    <span>${label}</span>
    <progress value=${value ?? nothing}></progress>
  </label>
`;
