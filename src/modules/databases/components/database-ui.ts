import { html, nothing, type TemplateResult } from "lit-html";
import type { DomainEvent, EventBus } from "@/core/events";
import type { SelectOption } from "@/shared/components/select";
import { formatFullDate } from "@/shared/format";
import type { PropertyValue } from "../model/property-value";
import type { FilterOperator } from "../model/view-query";
import type { DatabaseProperty, PropertyType } from "../model/workspace-database";
import type { DatabaseServices } from "../services";

export interface DatabaseUiDeps extends DatabaseServices {
  events: EventBus<DomainEvent>;
  onError: (error: unknown) => void;
}

export const PROPERTY_TYPES: readonly SelectOption<PropertyType>[] = [
  { value: "text", label: "Teks" },
  { value: "number", label: "Angka" },
  { value: "checkbox", label: "Kotak centang" },
  { value: "date", label: "Tanggal" },
  { value: "select", label: "Satu pilihan" },
  { value: "multi_select", label: "Beberapa pilihan" },
  { value: "url", label: "Alamat web" },
];

export const typeLabel = (type: PropertyType): string =>
  PROPERTY_TYPES.find(({ value }) => value === type)?.label ?? type;

const OPERATOR_LABELS: Record<FilterOperator, string> = {
  equals: "sama dengan",
  not_equals: "tidak sama dengan",
  contains: "memuat",
  not_contains: "tidak memuat",
  greater_than: "lebih dari",
  less_than: "kurang dari",
  is_empty: "kosong",
  is_not_empty: "tidak kosong",
};

const DATE_OPERATOR_LABELS: Partial<Record<FilterOperator, string>> = {
  equals: "tepat pada",
  greater_than: "setelah",
  less_than: "sebelum",
};

export const operatorLabel = (operator: FilterOperator, type: PropertyType): string =>
  (type === "date" && DATE_OPERATOR_LABELS[operator]) || OPERATOR_LABELS[operator];

export const countOf = (count: number, noun: string): string =>
  `${count.toLocaleString("id-ID")} ${noun}`;

const NUMBER = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 20 });

/** Nilai sebagai teks biasa, untuk nama baris dan sel tanpa hiasan. */
export function formatValue(type: PropertyType, value: PropertyValue): string {
  if (Array.isArray(value)) return value.join(", ");
  if (type === "date") return formatFullDate(Number(value));
  return typeof value === "number" ? NUMBER.format(value) : String(value);
}

/** Isi sel saat tidak diedit. Kotak centang diatur oleh barisnya. */
export function cellContent(
  { type }: DatabaseProperty,
  value: PropertyValue | undefined,
): TemplateResult | string | typeof nothing {
  if (value === undefined) return nothing;
  if (type === "select" || type === "multi_select") {
    return html`${[value].flat().map((name) => html`<span class="chip">${name}</span>`)}`;
  }
  if (type === "url") {
    const url = String(value);
    return html`
      <a href=${url} target="_blank" rel="noopener noreferrer" tabindex="-1"
        >${url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a
      >
    `;
  }
  return formatValue(type, value);
}
