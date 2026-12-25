import type { ViewFilter, ViewSort } from "./database-view";
import { isEmptyValue, type PropertyValue, type RecordValues } from "./property-value";
import type { DatabaseProperty, PropertyType } from "./workspace-database";

export type FilterOperator = ViewFilter["operator"];

const TEXT_OPERATORS = [
  "contains",
  "not_contains",
  "equals",
  "not_equals",
  "is_empty",
  "is_not_empty",
] as const;

/** Operator yang masuk akal untuk setiap tipe; yang pertama menjadi pilihan awal. */
export const FILTER_OPERATORS: Record<PropertyType, readonly FilterOperator[]> = {
  text: TEXT_OPERATORS,
  url: TEXT_OPERATORS,
  number: [
    "equals",
    "not_equals",
    "greater_than",
    "less_than",
    "is_empty",
    "is_not_empty",
  ],
  date: ["equals", "less_than", "greater_than", "is_empty", "is_not_empty"],
  checkbox: ["equals"],
  select: ["equals", "not_equals", "is_empty", "is_not_empty"],
  multi_select: ["contains", "not_contains", "is_empty", "is_not_empty"],
};

export const needsOperand = (operator: FilterOperator): boolean =>
  operator !== "is_empty" && operator !== "is_not_empty";

/**
 * Bentuk nilai pembanding. Alamat web dicari dengan potongan teks, dan beberapa pilihan
 * dicari satu per satu.
 */
export const operandOf = ({
  type,
  options,
}: DatabaseProperty): Pick<DatabaseProperty, "type" | "options"> => ({
  type: type === "url" ? "text" : type === "multi_select" ? "select" : type,
  ...(options && { options }),
});

/** Filter yang nilainya belum diisi tersimpan, tetapi belum menyaring apa pun. */
export const isActiveFilter = ({ operator, value }: ViewFilter): boolean =>
  !needsOperand(operator) || value !== undefined;

export interface ViewRow {
  values: RecordValues;
}

/**
 * Menyaring lalu mengurutkan. Semua filter harus cocok; urutan pertama paling menentukan,
 * dan baris yang setara tetap pada urutan `rows`.
 */
export function applyView<T extends ViewRow>(
  rows: readonly T[],
  properties: readonly DatabaseProperty[],
  { filters, sorts }: { filters: readonly ViewFilter[]; sorts: readonly ViewSort[] },
): T[] {
  const byId = new Map(properties.map((property) => [property.id, property]));
  const active = filters.filter(
    (filter) => isActiveFilter(filter) && byId.has(filter.propertyId),
  );
  const comparators = sorts.flatMap(({ propertyId, direction }) => {
    const property = byId.get(propertyId);
    return property ? [compareBy(property, direction)] : [];
  });
  return rows
    .filter(({ values }) =>
      active.every((filter) => matches(filter, values[filter.propertyId])),
    )
    .sort((a, b) => {
      for (const compare of comparators) {
        const order = compare(a.values, b.values);
        if (order !== 0) return order;
      }
      return 0;
    });
}

const fold = (value: unknown): unknown =>
  typeof value === "string" ? value.toLocaleLowerCase("id") : value;

function matches(
  { operator, value: operand }: ViewFilter,
  value: PropertyValue | undefined,
): boolean {
  if (operator === "is_empty") return isEmptyValue(value);
  if (operator === "is_not_empty") return !isEmptyValue(value);
  // Kotak yang tidak dicentang tidak memiliki nilai.
  if (typeof operand === "boolean") return (value ?? false) === operand;
  if (value === undefined)
    return operator === "not_equals" || operator === "not_contains";

  switch (operator) {
    case "equals":
      return fold(value) === fold(operand);
    case "not_equals":
      return fold(value) !== fold(operand);
    case "contains":
      return includes(value, operand);
    case "not_contains":
      return !includes(value, operand);
    case "greater_than":
      return Number(value) > Number(operand);
    case "less_than":
      return Number(value) < Number(operand);
  }
}

const includes = (value: PropertyValue, operand: unknown): boolean =>
  Array.isArray(value)
    ? value.includes(String(operand))
    : String(fold(value)).includes(String(fold(operand)));

const TEXT_ORDER = new Intl.Collator("id", { numeric: true, sensitivity: "base" });

type SortKey = string | number;

/** Baris yang kosong selalu di akhir, ke arah mana pun kolomnya diurutkan. */
function compareBy(
  { id, type, options = [] }: DatabaseProperty,
  direction: "asc" | "desc",
) {
  const sign = direction === "asc" ? 1 : -1;
  const keyOf = (value: PropertyValue): SortKey[] => {
    if (Array.isArray(value))
      return value.map((option) => options.indexOf(option)).sort((a, b) => a - b);
    if (type === "select") return [options.indexOf(String(value))];
    return [typeof value === "boolean" ? Number(value) : value];
  };
  return (a: RecordValues, b: RecordValues): number => {
    const [first, second] = [a[id], b[id]];
    if (type === "checkbox") return sign * (Number(first ?? 0) - Number(second ?? 0));
    if (first === undefined || second === undefined) {
      return Number(first === undefined) - Number(second === undefined);
    }
    return sign * compareKeys(keyOf(first), keyOf(second));
  };
}

function compareKeys(a: readonly SortKey[], b: readonly SortKey[]): number {
  for (const [index, first] of a.entries()) {
    const second = b[index];
    if (second === undefined) return 1;
    const order =
      typeof first === "string"
        ? TEXT_ORDER.compare(first, String(second))
        : first - Number(second);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** Isi awal baris baru, agar baris itu tidak langsung hilang oleh filter yang aktif. */
export const valuesMatching = (
  filters: readonly ViewFilter[],
  properties: readonly DatabaseProperty[],
): Record<string, PropertyValue> =>
  Object.fromEntries(
    filters.flatMap(({ propertyId, operator, value }) => {
      const type = properties.find(({ id }) => id === propertyId)?.type;
      if (value === undefined || type === undefined || type === "url") return [];
      if (type === "multi_select") {
        return operator === "contains" ? [[propertyId, [value as string]]] : [];
      }
      return operator === "equals" ? [[propertyId, value as PropertyValue]] : [];
    }),
  );
