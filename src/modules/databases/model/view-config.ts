import { createValueReader } from "./property-value";
import type { DatabaseView, ViewFilter } from "./database-view";
import type { PropertyChange } from "./property-change";
import { FILTER_OPERATORS, operandOf } from "./view-query";
import type { DatabaseProperty } from "./workspace-database";

/** Bagian view yang diatur pengguna. */
export type ViewConfig = Pick<DatabaseView, "filters" | "sorts" | "visibleProperties">;

/** Kolom yang tampil, sesuai urutan yang diatur pengguna. */
export const columnsOf = (
  { visibleProperties }: Pick<DatabaseView, "visibleProperties">,
  properties: readonly DatabaseProperty[],
): DatabaseProperty[] =>
  visibleProperties.flatMap(
    (id) => properties.find((property) => property.id === id) ?? [],
  );

/** Membuang rujukan ke property yang tidak ada dan filter yang tidak cocok dengan tipenya. */
export function cleanConfig<T extends ViewConfig>(
  view: T,
  properties: readonly DatabaseProperty[],
): T {
  const byId = new Map(properties.map((property) => [property.id, property]));
  const visible = [...new Set(view.visibleProperties)].filter((id) => byId.has(id));
  return {
    ...view,
    filters: view.filters.filter((filter) => fits(filter, byId.get(filter.propertyId))),
    sorts: view.sorts.filter(
      ({ propertyId }, index, all) =>
        byId.has(propertyId) &&
        all.findIndex((sort) => sort.propertyId === propertyId) === index,
    ),
    // Tabel tanpa kolom tidak dapat dipakai untuk memunculkan kolomnya kembali.
    visibleProperties: visible.length > 0 ? visible : [...byId.keys()],
  };
}

function fits({ operator, value }: ViewFilter, property?: DatabaseProperty): boolean {
  if (!property || !FILTER_OPERATORS[property.type].includes(operator)) return false;
  if (value === undefined) return true;
  const { id } = property;
  return (
    createValueReader([{ ...property, ...operandOf(property) }])({ [id]: value })[id] !==
    undefined
  );
}

/** Menyesuaikan view setelah definisi satu property berubah. */
export function followChange<T extends ViewConfig>(
  view: T,
  { before, after, optionNames }: PropertyChange,
): T {
  const filters = view.filters.flatMap((filter): ViewFilter[] => {
    if (filter.propertyId !== after.id) return [filter];
    // Arti pembandingnya ikut berubah bersama tipenya.
    if (before.type !== after.type) return [];
    if (!after.options || filter.value === undefined) return [filter];
    const value = optionNames.get(filter.value as string);
    return value === undefined ? [] : [{ ...filter, value }];
  });
  return { ...view, filters };
}
