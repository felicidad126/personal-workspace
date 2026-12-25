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
  { path: "/", label: "Dashboard", icon: dashboardIcon },
  { path: "/notes", label: "Notes", icon: notesIcon },
  { path: "/tasks", label: "Tasks", icon: tasksIcon },
  { path: "/projects", label: "Projects", icon: projectsIcon },
  { path: "/databases", label: "Databases", icon: databasesIcon },
  { path: "/settings", label: "Settings", icon: settingsIcon },
];

/** Halaman detail seperti `/notes/123` tetap menandai bagian induknya. */
export const isCurrentSection = (item: NavigationItem, path: string): boolean =>
  item.path === path || (item.path !== "/" && path.startsWith(`${item.path}/`));
