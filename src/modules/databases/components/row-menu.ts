import type { ID } from "@/core/types";
import { confirmAction } from "@/shared/components/dialog";
import type { MenuItem } from "@/shared/components/menu";
import type { DatabaseRow, RecordService } from "../services/record-service";
import { rowName } from "./data-grid";
import type { LoadedDatabase } from "./loaded-database";

/** Tindakan untuk satu baris, dihitung saat menunya dibuka. */
export function rowMenuItems(
  { visibleRows, columns, view }: LoadedDatabase,
  rowId: ID,
  records: RecordService,
  onError: (error: unknown) => void,
): MenuItem[] {
  const index = visibleRows.findIndex((row) => row.id === rowId);
  const row = visibleRows[index];
  if (!row) return [];

  const swapWith = (neighbour: DatabaseRow | undefined): Omit<MenuItem, "label"> => ({
    // Selama diurutkan menurut kolom, urutan sendiri tidak terlihat akibatnya.
    disabled: !neighbour || view.sorts.length > 0,
    onSelect: () => {
      if (neighbour) records.swap(rowId, neighbour.id).catch(onError);
    },
  });
  const remove = async () => {
    const name = rowName(row.values, columns);
    const confirmed = await confirmAction({
      title: "Hapus baris ini?",
      message: `${name.charAt(0).toUpperCase()}${name.slice(1)} beserta semua isinya akan dihapus permanen.`,
      confirmLabel: "Hapus baris",
    });
    if (confirmed) await records.delete(rowId);
  };
  return [
    { label: "Pindah ke atas", ...swapWith(visibleRows[index - 1]) },
    { label: "Pindah ke bawah", ...swapWith(visibleRows[index + 1]) },
    {
      label: "Hapus baris…",
      danger: true,
      onSelect: () => {
        remove().catch(onError);
      },
    },
  ];
}
