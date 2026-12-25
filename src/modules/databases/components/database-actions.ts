import { askText, confirmAction } from "@/shared/components/dialog";
import type { MenuItem } from "@/shared/components/menu";
import type { WorkspaceDatabase } from "../model/workspace-database";
import { validateDatabaseName } from "../services/database-deps";
import type { DatabaseService } from "../services/database-service";
import { countOf } from "./database-ui";

export const askDatabaseName = (current?: string): Promise<string | undefined> =>
  askText({
    title: current === undefined ? "Database baru" : "Ganti nama database",
    label: "Nama",
    value: current ?? "",
    confirmLabel: current === undefined ? "Buat database" : "Simpan nama",
    validate: validateDatabaseName,
  });

interface DatabaseActionDeps {
  databases: DatabaseService;
  recordCount: () => number;
  onError: (error: unknown) => void;
  onDeleted?: () => void;
}

/** Tindakan yang sama di daftar dan di halaman database. */
export const databaseMenuItems = (
  { id, name }: WorkspaceDatabase,
  { databases, recordCount, onError, onDeleted }: DatabaseActionDeps,
): MenuItem[] => [
  {
    label: "Ganti nama…",
    onSelect: () => {
      askDatabaseName(name)
        .then((next) => (next === undefined ? undefined : databases.rename(id, next)))
        .catch(onError);
    },
  },
  {
    label: "Hapus…",
    danger: true,
    onSelect: () => {
      const count = recordCount();
      confirmAction({
        title: "Hapus database ini?",
        message:
          count > 0
            ? `“${name}” dan ${countOf(count, "barisnya")} akan dihapus permanen.`
            : `“${name}” akan dihapus permanen.`,
        confirmLabel: "Hapus database",
      })
        .then(async (confirmed) => {
          if (!confirmed) return;
          await databases.delete(id);
          onDeleted?.();
        })
        .catch(onError);
    },
  },
];
