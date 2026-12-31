import { html, nothing, type TemplateResult } from "lit-html";
import { guard } from "lit-html/directives/guard.js";
import { live } from "lit-html/directives/live.js";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { moreIcon } from "@/shared/components/icons";
import { menuButton, type MenuItem } from "@/shared/components/menu";
import type { ViewSort } from "../model/database-view";
import type { PropertyValue } from "../model/property-value";
import type { DatabaseProperty } from "../model/workspace-database";
import type { DatabaseRow } from "../services/record-service";
import { cellEditor, type EditingCell } from "./cell-editor";
import { cellContent, formatValue } from "./database-ui";

export interface DataGridProps {
  columns: readonly DatabaseProperty[];
  rows: readonly DatabaseRow[];
  /** Jumlah kolom angka menurut ID kolomnya; baris jumlah tampil bila ada isinya. */
  totals: ReadonlyMap<ID, number>;
  sorts: readonly ViewSort[];
  editing: EditingCell | undefined;
  columnMenu: (property: DatabaseProperty) => readonly MenuItem[];
  rowMenu: (id: ID) => readonly MenuItem[];
}

export interface GridListeners {
  onClick: (event: MouseEvent) => void;
  onChange: (event: Event) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onFocusIn: (event: FocusEvent) => void;
  onFocusOut: (event: FocusEvent) => void;
}

export const cellId = (rowId: ID, propertyId: ID): string =>
  `cell-${rowId}-${propertyId}`;

/**
 * Tabel yang seluruh event-nya ditangani di satu tempat. Baris yang tidak berubah tidak
 * di-render ulang, agar mengubah satu sel tetap ringan pada ribuan baris. Peran ARIA ditulis
 * lengkap karena CSS mengganti `display` elemen tabelnya.
 */
export const dataGrid = (
  { columns, rows, totals, sorts, editing, columnMenu, rowMenu }: DataGridProps,
  listeners: GridListeners,
): TemplateResult => {
  // Definisi kolom dimuat ulang bersama datanya; isinya yang menentukan perubahan.
  const columnsKey = JSON.stringify(columns);
  return html`
    <!-- Firefox menjadikan area gulir perhentian Tab tersendiri; selnya sudah cukup. -->
    <div class="table-scroller" tabindex="-1">
      <table
        class="data-table"
        role="grid"
        aria-labelledby="database-title"
        aria-describedby="grid-help"
        @click=${listeners.onClick}
        @change=${listeners.onChange}
        @keydown=${listeners.onKeyDown}
        @focusin=${listeners.onFocusIn}
        @focusout=${listeners.onFocusOut}
      >
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader" tabindex="-1">
              <span class="visually-hidden">Tindakan baris</span>
            </th>
            ${repeat(
              columns,
              ({ id }) => id,
              (column) => columnHeader(column, sorts, columnMenu),
            )}
          </tr>
        </thead>
        <tbody role="rowgroup">
          ${repeat(
            rows,
            ({ id }) => id,
            (row) => {
              const edited = editing?.rowId === row.id ? editing : undefined;
              return guard([row.id, row.rev, columnsKey, edited], () =>
                gridRow(row, columns, edited, rowMenu),
              );
            },
          )}
        </tbody>
        ${
          totals.size > 0
            ? guard([columnsKey, JSON.stringify([...totals])], () =>
                totalsRow(columns, totals),
              )
            : nothing
        }
      </table>
    </div>
  `;
};

const columnHeader = (
  column: DatabaseProperty,
  sorts: readonly ViewSort[],
  columnMenu: DataGridProps["columnMenu"],
): TemplateResult => {
  const index = sorts.findIndex(({ propertyId }) => propertyId === column.id);
  const direction = sorts[index]?.direction;
  const label = direction === "asc" ? "ascending" : "descending";
  return html`
    <th
      scope="col"
      role="columnheader"
      data-type=${column.type}
      data-sort=${direction ?? nothing}
      aria-sort=${index === 0 ? label : nothing}
    >
      ${menuButton({
        id: `column-menu-${column.id}`,
        className: "column-button",
        title: column.name,
        content: html`<span>${column.name}</span>`,
        items: () => columnMenu(column),
        within: "grid",
      })}
    </th>
  `;
};

const gridRow = (
  { id, values }: DatabaseRow,
  columns: readonly DatabaseProperty[],
  editing: EditingCell | undefined,
  rowMenu: DataGridProps["rowMenu"],
): TemplateResult => html`
  <tr role="row" data-row=${id}>
    <td role="gridcell">
      ${menuButton({
        id: `row-menu-${id}`,
        className: "row-button",
        content: html`
          ${moreIcon}
          <span class="visually-hidden">Tindakan untuk ${rowName(values, columns)}</span>
        `,
        items: () => rowMenu(id),
        within: "grid",
      })}
    </td>
    ${columns.map((column, index) =>
      gridCell(id, column, values[column.id], {
        isRowHeader: index === 0,
        editing: editing?.property.id === column.id ? editing : undefined,
      }),
    )}
  </tr>
`;

/** Hanya dibaca: panah tidak berpindah ke sini, lihat `grid-navigation.ts`. */
const totalsRow = (
  columns: readonly DatabaseProperty[],
  totals: ReadonlyMap<ID, number>,
): TemplateResult => html`
  <tfoot role="rowgroup">
    <tr role="row">
      <td role="gridcell"></td>
      ${columns.map((column, index) => {
        const total = totals.get(column.id);
        if (total !== undefined) {
          return html`<td role="gridcell" data-type="number">
            <span class="visually-hidden">Jumlah ${column.name}:</span>
            ${formatValue("number", total)}
          </td>`;
        }
        return index === 0
          ? html`<th scope="row" role="rowheader">Jumlah</th>`
          : html`<td role="gridcell" data-type=${column.type}></td>`;
      })}
    </tr>
  </tfoot>
`;

/** Baris dikenali dari isi kolom pertamanya. */
export function rowName(
  values: DatabaseRow["values"],
  columns: readonly DatabaseProperty[],
): string {
  const [first] = columns;
  const value = first && values[first.id];
  return first && value !== undefined && first.type !== "checkbox"
    ? `“${formatValue(first.type, value)}”`
    : "baris tanpa nama";
}

const gridCell = (
  rowId: ID,
  property: DatabaseProperty,
  value: PropertyValue | undefined,
  { isRowHeader, editing }: { isRowHeader: boolean; editing: EditingCell | undefined },
): TemplateResult => {
  const id = cellId(rowId, property.id);
  const isCheckbox = property.type === "checkbox";
  const content = isCheckbox
    ? html`
        <label class="cell-check">
          <input
            id=${id}
            class="cell"
            type="checkbox"
            tabindex="-1"
            aria-label=${property.name}
            .checked=${live(value === true)}
          />
        </label>
      `
    : editing
      ? cellEditor(editing)
      : cellContent(property, value);
  const attributes = {
    id: isCheckbox ? nothing : id,
    className: isCheckbox ? nothing : "cell",
    tabindex: isCheckbox ? nothing : -1,
  };
  return isRowHeader
    ? html`<th
        scope="row"
        role="rowheader"
        id=${attributes.id}
        class=${attributes.className}
        tabindex=${attributes.tabindex}
        data-property=${property.id}
        data-type=${property.type}
        ?data-editing=${editing !== undefined}
      >
        ${content}
      </th>`
    : html`<td
        role="gridcell"
        id=${attributes.id}
        class=${attributes.className}
        tabindex=${attributes.tabindex}
        data-property=${property.id}
        data-type=${property.type}
        ?data-editing=${editing !== undefined}
      >
        ${content}
      </td>`;
};
