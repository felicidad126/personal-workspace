import { html, type TemplateResult } from "lit-html";
import { isActiveFilter } from "../model/view-query";
import { openColumnsPanel } from "./columns-panel";
import { openFilterPanel } from "./filter-panel";
import type { LoadedDatabase } from "./loaded-database";
import { openSortPanel } from "./sort-panel";
import type { ViewPanelDeps } from "./view-panel";

interface TableToolsActions extends ViewPanelDeps {
  addRow: () => void;
  addColumn: () => void;
}

/** Tombol di atas tabel. Jumlah filter dan urutan yang aktif ikut disebutkan. */
export const tableTools = (
  { database: { properties }, view }: LoadedDatabase,
  { addRow, addColumn, ...panel }: TableToolsActions,
): TemplateResult => {
  const open = (openPanel: () => Promise<void>) => () => {
    openPanel().catch(panel.onError);
  };
  const filterCount = view.filters.filter(isActiveFilter).length;
  return html`
    <div class="table-tools">
      <button class="button" data-variant="primary" type="button" @click=${addRow}>
        Tambah baris
      </button>
      <button class="button" type="button" @click=${addColumn}>Tambah kolom</button>
      <div class="button-row bar-end">
        <button
          class="button"
          type="button"
          @click=${open(() => openFilterPanel(properties, view.filters, panel))}
        >
          Filter${filterCount > 0 ? ` (${filterCount})` : ""}
        </button>
        <button
          class="button"
          type="button"
          @click=${open(() => openSortPanel(properties, view.sorts, panel))}
        >
          Urutkan${view.sorts.length > 0 ? ` (${view.sorts.length})` : ""}
        </button>
        <button
          class="button"
          type="button"
          @click=${open(() => openColumnsPanel(properties, view.visibleProperties, panel))}
        >
          Atur kolom
        </button>
      </div>
    </div>
  `;
};
