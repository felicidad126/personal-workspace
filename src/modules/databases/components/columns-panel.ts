import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { chevronDownIcon, chevronUpIcon } from "@/shared/components/icons";
import type { DatabaseProperty } from "../model/workspace-database";
import { typeLabel } from "./database-ui";
import { openViewPanel, type ViewPanelDeps } from "./view-panel";

interface ColumnRow {
  property: DatabaseProperty;
  isVisible: boolean;
}

/** Kolom yang tampil lebih dulu, lalu yang disembunyikan. */
export function toColumnRows(
  properties: readonly DatabaseProperty[],
  visibleIds: readonly ID[],
): ColumnRow[] {
  const visible = visibleIds.flatMap(
    (id) => properties.find((item) => item.id === id) ?? [],
  );
  const hidden = properties.filter((property) => !visible.includes(property));
  return [
    ...visible.map((property) => ({ property, isVisible: true })),
    ...hidden.map((property) => ({ property, isVisible: false })),
  ];
}

export const openColumnsPanel = (
  properties: readonly DatabaseProperty[],
  visibleIds: readonly ID[],
  deps: ViewPanelDeps,
): Promise<void> =>
  openViewPanel<{ rows: readonly ColumnRow[] }>({
    ...deps,
    title: "Atur kolom",
    initial: { rows: toColumnRows(properties, visibleIds) },
    toChanges: ({ rows }) => ({
      visibleProperties: rows
        .filter(({ isVisible }) => isVisible)
        .map(({ property }) => property.id),
    }),
    content: ({ rows }, store) => {
      const visibleCount = rows.filter(({ isVisible }) => isVisible).length;
      const move = ({ id }: DatabaseProperty, step: 1 | -1) => {
        const current = store.get().rows;
        const index = current.findIndex(({ property }) => property.id === id);
        const row = current[index];
        if (!row || !current[index + step]) return;
        store.set({ rows: current.toSpliced(index, 1).toSpliced(index + step, 0, row) });
      };
      const moveButton = (
        index: number,
        step: 1 | -1,
        property: DatabaseProperty,
      ) => html`
        <button
          id="column-${step === 1 ? "lower" : "raise"}-${property.id}"
          class="icon-button"
          type="button"
          aria-disabled=${rows[index + step] ? nothing : "true"}
          @click=${() => {
            move(property, step);
          }}
        >
          ${step === 1 ? chevronDownIcon : chevronUpIcon}
          <span class="visually-hidden"
            >${step === 1 ? "Turunkan" : "Naikkan"} ${property.name}</span
          >
        </button>
      `;
      return html`
        <p class="field-hint">
          Menyembunyikan kolom tidak menghapus isinya. Kolom teratas tampil paling kiri.
        </p>
        <ul class="column-rows">
          ${repeat(
            rows,
            ({ property }) => property.id,
            ({ property, isVisible }, index) => {
              const isLastVisible = isVisible && visibleCount === 1;
              return html`
                <li>
                  <label>
                    <input
                      type="checkbox"
                      .checked=${isVisible}
                      ?disabled=${isLastVisible}
                      @change=${({ currentTarget }: Event) => {
                        const { checked } = currentTarget as HTMLInputElement;
                        store.set({
                          rows: store
                            .get()
                            .rows.map((row) =>
                              row.property.id === property.id
                                ? { ...row, isVisible: checked }
                                : row,
                            ),
                        });
                      }}
                    />
                    <span>${property.name}</span>
                    <span class="note-meta">${typeLabel(property.type)}</span>
                  </label>
                  ${moveButton(index, -1, property)} ${moveButton(index, 1, property)}
                </li>
              `;
            },
          )}
        </ul>
      `;
    },
  });
