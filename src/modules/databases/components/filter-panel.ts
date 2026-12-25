import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { newId } from "@/core/utilities";
import { closeIcon } from "@/shared/components/icons";
import { select } from "@/shared/components/select";
import type { ViewFilter } from "../model/database-view";
import { parseInput, toInputText, type PropertyValue } from "../model/property-value";
import {
  FILTER_OPERATORS,
  needsOperand,
  operandOf,
  type FilterOperator,
} from "../model/view-query";
import type { DatabaseProperty } from "../model/workspace-database";
import { operatorLabel } from "./database-ui";
import { openViewPanel, type ViewPanelDeps } from "./view-panel";

interface FilterRow {
  key: ID;
  property: DatabaseProperty;
  operator: FilterOperator;
  text: string;
}

/** Filter awal untuk sebuah kolom: operator paling umum, tanpa pembanding. */
const newRow = (property: DatabaseProperty): FilterRow => {
  const [operator = "equals"] = FILTER_OPERATORS[property.type];
  return {
    key: newId(),
    property,
    operator,
    text: property.type === "checkbox" ? "true" : "",
  };
};

const parseRow = ({ property, text }: FilterRow) => parseInput(operandOf(property), text);

export function toFilter(row: FilterRow): ViewFilter {
  const { property, operator } = row;
  const { value, problem } = { value: undefined, problem: undefined, ...parseRow(row) };
  const isFilled = needsOperand(operator) && problem === undefined && value !== undefined;
  return { propertyId: property.id, operator, ...(isFilled && { value }) };
}

export function toFilterRow(
  { propertyId, operator, value }: ViewFilter,
  properties: readonly DatabaseProperty[],
): FilterRow[] {
  const property = properties.find(({ id }) => id === propertyId);
  if (!property) return [];
  const text = toInputText(property.type, value as PropertyValue | undefined);
  return [{ key: newId(), property, operator, text }];
}

export const openFilterPanel = (
  properties: readonly DatabaseProperty[],
  filters: readonly ViewFilter[],
  deps: ViewPanelDeps,
): Promise<void> =>
  openViewPanel<{ rows: readonly FilterRow[] }>({
    ...deps,
    title: "Filter",
    initial: { rows: filters.flatMap((filter) => toFilterRow(filter, properties)) },
    toChanges: ({ rows }) => ({ filters: rows.map(toFilter) }),
    content: ({ rows }, store) => {
      const change = (key: ID, patch: Partial<FilterRow>) => {
        store.set({
          rows: store
            .get()
            .rows.map((item) => (item.key === key ? { ...item, ...patch } : item)),
        });
      };
      return html`
        <p class="field-hint">
          ${
            rows.length > 0
              ? "Baris tampil bila cocok dengan semua filter di bawah ini."
              : "Belum ada filter. Semua baris ditampilkan."
          }
        </p>
        <ul class="view-rules">
          ${repeat(
            rows,
            ({ key }) => key,
            (row) =>
              filterRow(row, properties, {
                change: (patch) => {
                  change(row.key, patch);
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
          @click=${() => {
            const [property] = properties;
            if (property) store.set({ rows: [...store.get().rows, newRow(property)] });
          }}
        >
          Tambah filter
        </button>
      `;
    },
  });

interface FilterRowActions {
  change: (patch: Partial<FilterRow>) => void;
  remove: () => void;
}

const filterRow = (
  row: FilterRow,
  properties: readonly DatabaseProperty[],
  { change, remove }: FilterRowActions,
): TemplateResult => {
  const { key, property, operator } = row;
  return html`
    <li class="view-rule">
      ${select({
        label: "Kolom",
        options: properties.map(({ id, name }) => ({ value: id, label: name })),
        value: property.id,
        onChange: (id) => {
          const next = properties.find((candidate) => candidate.id === id);
          if (next) change({ ...newRow(next), key });
        },
      })}
      ${
        property.type === "checkbox"
          ? nothing
          : select({
              label: "Syarat",
              options: FILTER_OPERATORS[property.type].map((value) => ({
                value,
                label: operatorLabel(value, property.type),
              })),
              value: operator,
              onChange: (next) => {
                change({ operator: next });
              },
            })
      }
      <button
        id="filter-remove-${key}"
        class="icon-button"
        type="button"
        @click=${remove}
      >
        ${closeIcon}<span class="visually-hidden">Hapus filter ${property.name}</span>
      </button>
      ${needsOperand(operator) ? operandField(row, change) : nothing}
    </li>
  `;
};

const operandField = (
  row: FilterRow,
  change: (patch: Partial<FilterRow>) => void,
): TemplateResult => {
  const { key, property, text } = row;
  const { type, options = [] } = operandOf(property);
  const onChange = (next: string) => {
    change({ text: next });
  };
  if (type === "checkbox") {
    return select({
      label: "Nilai",
      options: [
        { value: "true", label: "Dicentang" },
        { value: "false", label: "Tidak dicentang" },
      ],
      value: text,
      onChange,
    });
  }
  if (type === "select") {
    return select({
      label: "Nilai",
      options: [
        { value: "", label: "Pilih nilai" },
        ...options.map((option) => ({ value: option, label: option })),
      ],
      value: text,
      onChange,
    });
  }
  const { problem } = parseRow(row);
  return html`
    <input
      class="input"
      type=${type === "date" ? "date" : "text"}
      inputmode=${type === "number" ? "decimal" : nothing}
      autocomplete="off"
      aria-label="Nilai"
      aria-invalid=${problem ? "true" : "false"}
      aria-describedby="filter-hint-${key}"
      .value=${text}
      @input=${({ currentTarget }: Event) => {
        onChange((currentTarget as HTMLInputElement).value);
      }}
    />
    <p id="filter-hint-${key}" class="field-hint" ?data-invalid=${problem !== undefined}>
      ${problem ?? (text.trim() ? undefined : "Isi nilainya agar filter ini berlaku.")}
    </p>
  `;
};
