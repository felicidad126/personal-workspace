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
  { path: "/", label: "Dasbor", icon: dashboardIcon },
  { path: "/notes", label: "Catatan", icon: notesIcon },
  { path: "/tasks", label: "Tugas", icon: tasksIcon },
  { path: "/projects", label: "Project", icon: projectsIcon },
  { path: "/databases", label: "Database", icon: databasesIcon },
  { path: "/settings", label: "Pengaturan", icon: settingsIcon },
];

/** Halaman detail seperti `/notes/123` tetap menandai bagian induknya. */
export const isCurrentSection = (item: NavigationItem, path: string): boolean =>
  item.path === path || (item.path !== "/" && path.startsWith(`${item.path}/`));
