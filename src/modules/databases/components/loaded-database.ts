import type { ID } from "@/core/types";
import type { DatabaseView } from "../model/database-view";
import type { PropertyValue, RecordValues } from "../model/property-value";
import { columnsOf } from "../model/view-config";
import { applyView, isActiveFilter } from "../model/view-query";
import type { DatabaseProperty, WorkspaceDatabase } from "../model/workspace-database";
import type { DatabaseRow } from "../services/record-service";
import { countOf } from "./database-ui";

export interface LoadedDatabase {
  database: WorkspaceDatabase;
  view: DatabaseView;
  /** Semua baris sesuai urutan yang diatur pengguna. */
  rows: readonly DatabaseRow[];
  /** Baris dan kolom yang tampil menurut view. */
  visibleRows: readonly DatabaseRow[];
  columns: readonly DatabaseProperty[];
}

export const arrange = (
  database: WorkspaceDatabase,
  view: DatabaseView,
  rows: readonly DatabaseRow[],
): LoadedDatabase => ({
  database,
  view,
  rows,
  visibleRows: applyView(rows, database.properties, view),
  columns: columnsOf(view, database.properties),
});

/** Mengganti satu sel di memori, sebelum penyimpanannya selesai. */
export function withValue(
  { database, view, rows }: LoadedDatabase,
  { id, rev, values }: DatabaseRow,
  propertyId: ID,
  value: PropertyValue | undefined,
): LoadedDatabase {
  const entries = Object.entries(values).filter(([key]) => key !== propertyId);
  if (value !== undefined) entries.push([propertyId, value]);
  const next = { id, rev: rev + 1, values: Object.fromEntries(entries) as RecordValues };
  return arrange(
    database,
    view,
    rows.map((row) => (row.id === id ? next : row)),
  );
}

export function summaryOf({ rows, visibleRows, view }: LoadedDatabase): string {
  if (rows.length === 0)
    return "Belum ada baris. Pilih “Tambah baris” untuk mulai mengisi.";
  return view.filters.some(isActiveFilter)
    ? `${visibleRows.length.toLocaleString("id-ID")} dari ${countOf(rows.length, "baris")} cocok dengan filter.`
    : countOf(rows.length, "baris");
}
