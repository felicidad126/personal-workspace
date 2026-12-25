import { html, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { newId } from "@/core/utilities";
import { closeIcon } from "@/shared/components/icons";
import { select, type SelectOption } from "@/shared/components/select";
import type { ViewSort } from "../model/database-view";
import type { DatabaseProperty } from "../model/workspace-database";
import { openViewPanel, type ViewPanelDeps } from "./view-panel";

type SortRow = ViewSort & { key: ID };

const DIRECTIONS: readonly SelectOption<ViewSort["direction"]>[] = [
  { value: "asc", label: "Naik" },
  { value: "desc", label: "Turun" },
];

export const openSortPanel = (
  properties: readonly DatabaseProperty[],
  sorts: readonly ViewSort[],
  deps: ViewPanelDeps,
): Promise<void> =>
  openViewPanel<{ rows: readonly SortRow[] }>({
    ...deps,
    title: "Urutkan",
    initial: { rows: sorts.map((sort) => ({ ...sort, key: newId() })) },
    toChanges: ({ rows }) => ({
      sorts: rows.map(({ propertyId, direction }) => ({ propertyId, direction })),
    }),
    content: ({ rows }, store) => {
      // Setiap kolom cukup diurutkan sekali.
      const unused = properties.filter(({ id }) =>
        rows.every(({ propertyId }) => propertyId !== id),
      );
      const [next] = unused;
      return html`
        <p class="field-hint">
          ${
            rows.length > 0
              ? "Urutan pertama paling menentukan. Baris yang kosong selalu di akhir."
              : "Belum diurutkan. Baris mengikuti urutan yang Anda atur sendiri."
          }
        </p>
        <ul class="view-rules">
          ${repeat(
            rows,
            ({ key }) => key,
            (row) =>
              sortRow(row, properties, unused, {
                change: (patch) => {
                  store.set({
                    rows: store
                      .get()
                      .rows.map((item) =>
                        item.key === row.key ? { ...item, ...patch } : item,
                      ),
                  });
                },
                remove: () => {
                  store.set({
                    rows: store.get().rows.filter((item) => item.key !== row.key),
                  });
                },
              }),
          )}
        </ul>
        <button
          class="button"
          type="button"
          ?hidden=${!next}
          @click=${() => {
            if (!next) return;
            const added: SortRow = {
              key: newId(),
              propertyId: next.id,
              direction: "asc",
            };
            store.set({ rows: [...store.get().rows, added] });
          }}
        >
          Tambah urutan
        </button>
      `;
    },
  });

interface SortRowActions {
  change: (patch: Partial<ViewSort>) => void;
  remove: () => void;
}

const sortRow = (
  { key, propertyId, direction }: SortRow,
  properties: readonly DatabaseProperty[],
  unused: readonly DatabaseProperty[],
  { change, remove }: SortRowActions,
): TemplateResult => {
  const property = properties.find(({ id }) => id === propertyId);
  return html`
    <li class="view-rule">
      ${select({
        label: "Kolom",
        options: properties
          .filter((candidate) => candidate === property || unused.includes(candidate))
          .map(({ id, name }) => ({ value: id, label: name })),
        value: propertyId,
        onChange: (id) => {
          change({ propertyId: id });
        },
      })}
      ${select({
        label: "Arah",
        options: DIRECTIONS,
        value: direction,
        onChange: (next) => {
          change({ direction: next });
        },
      })}
      <button id="sort-remove-${key}" class="icon-button" type="button" @click=${remove}>
        ${closeIcon}<span class="visually-hidden">Hapus urutan ${property?.name}</span>
      </button>
    </li>
  `;
};
