import type { ID } from "@/core/types";
import type { MenuItem } from "@/shared/components/menu";
import type { DatabaseView, ViewSort } from "../model/database-view";
import type { ViewConfig } from "../model/view-config";
import type { DatabaseProperty } from "../model/workspace-database";

interface ColumnMenuActions {
  edit: () => void;
  remove: () => void;
  updateView: (changes: Partial<ViewConfig>) => void;
}

/** Tindakan untuk satu kolom, dibuka dari judulnya. */
export function columnMenuItems(
  { id }: DatabaseProperty,
  { sorts, visibleProperties }: DatabaseView,
  isOnlyProperty: boolean,
  { edit, remove, updateView }: ColumnMenuActions,
): MenuItem[] {
  const index = visibleProperties.indexOf(id);
  const sort = sorts.find(({ propertyId }) => propertyId === id);
  const sortBy = (direction: ViewSort["direction"]) => () => {
    updateView({ sorts: [{ propertyId: id, direction }] });
  };
  const moveBy = (step: 1 | -1) => () => {
    updateView({ visibleProperties: moved(visibleProperties, index, step) });
  };
  return [
    { label: "Ubah kolom…", onSelect: edit },
    { label: "Urutkan naik", onSelect: sortBy("asc") },
    { label: "Urutkan turun", onSelect: sortBy("desc") },
    ...(sort
      ? [
          {
            label: "Hapus urutan",
            onSelect: () => {
              updateView({ sorts: sorts.filter((item) => item !== sort) });
            },
          },
        ]
      : []),
    { label: "Geser ke kiri", disabled: index === 0, onSelect: moveBy(-1) },
    {
      label: "Geser ke kanan",
      disabled: index === visibleProperties.length - 1,
      onSelect: moveBy(1),
    },
    {
      label: "Sembunyikan",
      disabled: visibleProperties.length === 1,
      onSelect: () => {
        updateView({
          visibleProperties: visibleProperties.filter((item) => item !== id),
        });
      },
    },
    { label: "Hapus kolom…", danger: true, disabled: isOnlyProperty, onSelect: remove },
  ];
}

export const moved = (ids: readonly ID[], index: number, step: 1 | -1): ID[] => {
  const id = ids[index];
  return id === undefined
    ? [...ids]
    : ids.toSpliced(index, 1).toSpliced(index + step, 0, id);
};
