import type { ID } from "@/core/types";
import { confirmAction } from "@/shared/components/dialog";
import type { PropertyDraft, SchemaImpact } from "../model/property-change";
import type { DatabaseProperty } from "../model/workspace-database";
import type { SchemaService } from "../services/schema-service";
import { countOf, typeLabel } from "./database-ui";

/** Meminta persetujuan bila perubahan mengonversi atau mengosongkan isi record. */
export function confirmChange(
  before: DatabaseProperty,
  after: PropertyDraft,
  { converted, lost }: SchemaImpact,
): Promise<boolean> {
  const isTypeChange = before.type !== after.type;
  if (lost === 0 && (converted === 0 || !isTypeChange)) return Promise.resolve(true);
  if (!isTypeChange) {
    return confirmAction({
      title: "Hapus pilihan yang masih dipakai?",
      message: `${countOf(lost, "baris")} memakai pilihan yang dihapus. Pilihan itu akan dikosongkan dari baris tersebut.`,
      confirmLabel: "Hapus pilihan",
    });
  }
  const effects = [
    converted > 0 && `${countOf(converted, "baris")} akan dikonversi.`,
    lost > 0 &&
      `${countOf(lost, "baris")} akan kehilangan isi kolom ini karena tidak dapat dikonversi.`,
  ].filter((effect) => effect !== false);
  return confirmAction({
    title: `Ganti tipe “${before.name}” menjadi ${typeLabel(after.type)}?`,
    message: [...effects, "Kolom lain tidak berubah."].join(" "),
    confirmLabel: "Ganti tipe",
  });
}

/** Menghapus kolom setelah jumlah isinya yang ikut hilang disetujui. */
export async function deleteProperty(
  schema: SchemaService,
  databaseId: ID,
  { id, name }: DatabaseProperty,
): Promise<void> {
  const { lost } = await schema.preview(databaseId, id);
  const confirmed = await confirmAction({
    title: "Hapus kolom ini?",
    message:
      lost > 0
        ? `“${name}” beserta isinya di ${countOf(lost, "baris")} akan dihapus permanen.`
        : `“${name}” akan dihapus permanen. Kolom ini belum memiliki isi.`,
    confirmLabel: "Hapus kolom",
  });
  if (confirmed) await schema.remove(databaseId, id);
}
