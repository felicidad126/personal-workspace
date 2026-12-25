import type { ID } from "@/core/types";
import { applyPatch } from "@/core/utilities";
import { confirmAction } from "@/shared/components/dialog";
import type { MenuItem } from "@/shared/components/menu";
import type { Project } from "../model/project";
import type { ProjectService } from "../services/project-service";
import { openProjectForm } from "./project-form";

interface ProjectActionCallbacks {
  onError: (error: unknown) => void;
  onDeleted?: () => void;
}

/** Meminta isian project baru. Mengembalikan ID-nya, atau `undefined` bila dibatalkan. */
export async function createProject(
  projects: ProjectService,
  initialName?: string,
): Promise<ID | undefined> {
  let createdId: ID | undefined;
  await openProjectForm(
    undefined,
    async (values) => {
      const { name, status } = values;
      createdId = (await projects.create(applyPatch({ name, status }, values))).id;
    },
    initialName,
  );
  return createdId;
}

/** Tindakan yang sama di daftar dan di halaman project. */
export const projectMenuItems = (
  project: Project,
  projects: ProjectService,
  { onError, onDeleted }: ProjectActionCallbacks,
): MenuItem[] => {
  const { id, name, archived } = project;
  return [
    {
      label: "Ubah…",
      onSelect: () => {
        openProjectForm(project, (values) => projects.update(id, values)).catch(onError);
      },
    },
    {
      label: archived ? "Pulihkan dari arsip" : "Arsipkan",
      onSelect: () => {
        projects.update(id, { archived: !archived }).catch(onError);
      },
    },
    {
      label: "Hapus…",
      danger: true,
      onSelect: () => {
        confirmAction({
          title: "Hapus project ini?",
          message: `“${name}” akan dihapus permanen. Tugas dan catatannya tetap ada, hanya tidak lagi berada di project ini.`,
          confirmLabel: "Hapus project",
        })
          .then(async (confirmed) => {
            if (!confirmed) return;
            await projects.delete(id);
            onDeleted?.();
          })
          .catch(onError);
      },
    },
  ];
};
