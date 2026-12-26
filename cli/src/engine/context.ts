import type { DataServices } from "@/app/data-services";
import type { BackupService } from "@/modules/backup";
import { commandFor } from "../commands/definition";
import { CliError } from "../errors";

/** Yang tersedia bagi perintah data, baik di Node maupun di dalam browser. */
export interface DataContext extends DataServices {
  backup: BackupService;
  /** Tanggal hari ini; lihat `dateSchema`. */
  today: number;
  /** Pengguna sudah menyetujui hilangnya data. */
  confirmed: boolean;
}

export const dataCommand = commandFor<DataContext>();

/** Harus dipanggil sebelum ada data yang diubah. */
export function confirmLoss({ confirmed }: DataContext, message: string): void {
  if (!confirmed) throw new CliError("confirmation_required", message);
}

const MAX_NAMES = 5;

/** Menyebut data yang akan hilang, misalnya “A”, “B”, dan 3 lainnya. */
export function quoteAll(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMES).map((name) => `“${name}”`);
  const rest = names.length - shown.length;
  return [...shown, ...(rest > 0 ? [`dan ${rest} lainnya`] : [])].join(", ");
}
