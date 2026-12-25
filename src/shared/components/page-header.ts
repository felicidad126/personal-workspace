import { html, nothing, type TemplateResult } from "lit-html";

/** Setiap halaman memiliki satu header ini; router memindahkan fokus ke `h1`-nya. */
export const pageHeader = (title: string, description?: string): TemplateResult => html`
  <header class="page-header">
    <h1 tabindex="-1">${title}</h1>
    ${description ? html`<p>${description}</p>` : nothing}
  </header>
`;
