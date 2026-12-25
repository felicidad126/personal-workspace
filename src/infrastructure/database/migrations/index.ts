import type { MigrationList } from "./migration";
import { v1 } from "./v1";

/** Versi database sama dengan jumlah migrasi. Tambahkan migrasi baru di akhir. */
export const MIGRATIONS: MigrationList = [v1];
