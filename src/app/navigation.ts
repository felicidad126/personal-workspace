import type { TemplateResult } from "lit-html";
import {
  dashboardIcon,
  databasesIcon,
  notesIcon,
  projectsIcon,
  settingsIcon,
  tasksIcon,
} from "@/shared/components/icons";

export interface NavigationItem {
  path: string;
  label: string;
  icon: TemplateResult;
}

export const NAVIGATION: readonly NavigationItem[] = [
  { path: "/", label: "Hari ini", icon: dashboardIcon },
  { path: "/tasks", label: "Tugas", icon: tasksIcon },
  { path: "/notes", label: "Catatan", icon: notesIcon },
  { path: "/projects", label: "Proyek", icon: projectsIcon },
  { path: "/databases", label: "Tabel", icon: databasesIcon },
];

/** Tampil terpisah di bagian bawah sidebar: jarang dibuka, dan bukan isi workspace. */
export const SETTINGS_ITEM: NavigationItem = {
  path: "/settings",
  label: "Pengaturan",
  icon: settingsIcon,
};

/** Halaman detail seperti `/notes/123` tetap menandai bagian induknya. */
export const isCurrentSection = (item: NavigationItem, path: string): boolean =>
  item.path === path || (item.path !== "/" && path.startsWith(`${item.path}/`));
