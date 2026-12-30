import type { ID } from "@/core/types";
import { createProject, type ProjectService } from "@/modules/projects";
import type { NoteService } from "@/modules/notes";
import {
  openCommandPalette,
  searchHref,
  type PaletteCommand,
  type SearchHit,
  type SearchService,
} from "@/modules/search";
import { openTaskPanel, type TaskUiDeps } from "@/modules/tasks";
import { askText } from "@/shared/components/dialog";
import { plusIcon } from "@/shared/components/icons";
import { NAVIGATION, SETTINGS_ITEM } from "./navigation";

export interface PaletteDeps {
  search: SearchService;
  notes: NoteService;
  projects: ProjectService;
  taskUi: TaskUiDeps;
  onError: (error: unknown) => void;
}

/** Termasuk nama Inggrisnya, yang juga dipakai di alamat halaman. */
const PAGE_KEYWORDS: Record<string, string> = {
  "/": "dashboard beranda ringkasan hari ini",
  "/notes": "notes",
  "/tasks": "tasks",
  "/projects": "projects proyek",
  "/databases": "databases tabel data",
  "/settings": "settings tema penyimpanan",
};

const isApple = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Untuk ditampilkan dan untuk `aria-keyshortcuts`. */
export const PALETTE_SHORTCUT = isApple
  ? { label: "⌘K", keys: "Meta+K" }
  : { label: "Ctrl K", keys: "Control+K" };

const goTo = (hash: string) => {
  location.hash = hash;
};

/** Memasang pintasan palet. Mengembalikan fungsi untuk membukanya dari tombol. */
export function installPalette(deps: PaletteDeps): () => void {
  const { search, onError } = deps;
  const openTask = (id: ID) => openTaskPanel(id, deps.taskUi);
  const open = () => {
    openCommandPalette({
      search,
      commands: paletteCommands(deps, openTask),
      openHit: ({ id, type }: SearchHit) => {
        if (type === "task") openTask(id).catch(onError);
        else goTo(`#/${type === "note" ? "notes" : "projects"}/${id}`);
      },
      openResults: (text) => {
        goTo(searchHref({ text, type: undefined }));
      },
      onError,
    }).catch(onError);
  };

  window.addEventListener("keydown", (event) => {
    const hasModifier = isApple ? event.metaKey : event.ctrlKey;
    if (!hasModifier || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== "k") return;
    // Tanpa ini, browser membuka pencariannya sendiri.
    event.preventDefault();
    // Dialog yang terbuka mungkin berisi isian yang belum disimpan.
    if (!document.querySelector("dialog:modal")) open();
  });
  return open;
}

function paletteCommands(
  { notes, projects, taskUi, onError }: PaletteDeps,
  openTask: (id: ID) => Promise<void>,
): PaletteCommand[] {
  const createTask = async (text: string) => {
    const title =
      text ||
      (await askText({
        title: "Tugas baru",
        label: "Judul",
        value: "",
        confirmLabel: "Buat tugas",
        validate: (value) => (value.trim() ? undefined : "Isi judul tugas."),
      }));
    if (!title) return;
    const { id } = await taskUi.tasks.create({ title });
    // Panelnya sekaligus menjadi tempat mengisi tenggat dan project.
    await openTask(id);
  };
  const create = (
    id: string,
    label: string,
    keywords: string,
    run: (text: string) => Promise<void>,
  ): PaletteCommand => ({
    id,
    label,
    keywords,
    icon: plusIcon,
    takesText: true,
    run: (text) => {
      run(text).catch(onError);
    },
  });

  return [
    create("create-task", "Buat tugas", "task baru tambah", createTask),
    create("create-note", "Buat catatan", "note baru tambah", async (title) => {
      goTo(`#/notes/${(await notes.create({ title })).id}`);
    }),
    create("create-project", "Buat proyek", "proyek baru tambah", async (name) => {
      const id = await createProject(projects, name);
      if (id) goTo(`#/projects/${id}`);
    }),
    ...[...NAVIGATION, SETTINGS_ITEM].map(({ path, label, icon }) => ({
      id: `open${path.replace("/", "-")}`,
      label: `Buka ${label}`,
      keywords: PAGE_KEYWORDS[path] ?? "",
      icon,
      run: () => {
        goTo(`#${path}`);
      },
    })),
  ];
}
