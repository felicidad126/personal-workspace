import { html, nothing, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import { backIcon, notesIcon, plusIcon } from "@/shared/components/icons";
import { titleOf } from "../model/page";
import type { NoteDirectory } from "../services/note-directory";

/** Tautan ke semua halaman yang memuat `id`, mulai dari daftar catatan. */
export function breadcrumbs(directory: NoteDirectory, id: ID): TemplateResult {
  const tree = directory.tree(directory.get(id)?.archived);
  return html`
    <nav class="breadcrumbs" aria-label="Letak halaman">
      <ol>
        <li><a class="back-link" href="#/notes">${backIcon} Semua catatan</a></li>
        ${tree
          .ancestorsOf(id)
          .map(
            (page) => html`<li><a href="#/notes/${page.id}">${titleOf(page)}</a></li>`,
          )}
      </ol>
    </nav>
  `;
}

/** Halaman tepat di dalam `id`, beserta tombol untuk menambahnya. */
export function subpages(
  directory: NoteDirectory,
  id: ID,
  onAdd: (() => void) | undefined,
): TemplateResult {
  const children = directory.tree(directory.get(id)?.archived).childrenOf(id);
  return html`
    <section class="section" aria-labelledby="note-children">
      <h2 id="note-children">Halaman di dalam</h2>
      ${
        children.length > 0
          ? html`<ul class="subpage-list">
              ${children.map(
                (page) => html`
                  <li><a href="#/notes/${page.id}">${notesIcon} ${titleOf(page)}</a></li>
                `,
              )}
            </ul>`
          : nothing
      }
      ${
        onAdd
          ? html`<div>
              <button class="button" type="button" @click=${onAdd}>
                ${plusIcon} Tambah halaman di dalam
              </button>
            </div>`
          : nothing
      }
    </section>
  `;
}
