import { html } from "lit-html";
import type { Store } from "@/core/utilities";
import { pageHeader } from "@/shared/components/page-header";
import { mountStatic, type Unmount } from "@/shared/view";
import type { TaskFilter } from "./task-filter";
import { mountTaskList } from "./task-list";
import type { TaskUiDeps } from "./task-ui";

export function mountTasksPage(
  root: HTMLElement,
  deps: TaskUiDeps,
  filter: Store<TaskFilter>,
): Unmount {
  const host = document.createElement("div");
  host.className = "task-section";
  const unmountPage = mountStatic(
    root,
    html`<div class="page page-wide">${pageHeader("Tugas")} ${host}</div>`,
  );
  const unmountList = mountTaskList(host, deps, {
    filter,
    isGrouped: true,
    addLabel: "Tambah tugas",
  });
  return () => {
    unmountList();
    unmountPage();
  };
}
