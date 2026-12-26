import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { styleMap } from "lit-html/directives/style-map.js";
import type { ID } from "@/core/types";
import { createStore } from "@/core/utilities";
import { chevronRightIcon, moreIcon, plusIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { mountView, type Unmount } from "@/shared/view";
import { titleOf } from "../model/page";
import type { NoteDirectory, NoteEntry } from "../services/note-directory";
import type { NoteActions } from "./note-actions";

/** Ribuan halaman di satu tingkat baru ditampilkan seluruhnya bila diminta. */
const MAX_SIBLINGS = 100;

export interface PageTreeDeps {
  directory: NoteDirectory;
  actions: NoteActions;
  /** Yang terbuka saat aplikasi terakhir dipakai. */
  expanded: readonly ID[];
  onExpandedChange: (expanded: ID[]) => void;
  openList: () => void;
}

export interface PageTreeController {
  /** Dapat dipasang di beberapa tempat sekaligus. `name` harus unik. */
  mount: (root: HTMLElement, name: string) => Unmount;
  /** Menandai catatan yang sedang dibuka dan membuka semua halaman yang memuatnya. */
  setCurrent: (id: ID | undefined) => void;
}

interface TreeState {
  current: ID | undefined;
  expanded: ReadonlySet<ID>;
  /** Tingkat yang ditampilkan seluruhnya; "" untuk tingkat teratas. */
  uncapped: ReadonlySet<ID>;
}

/** Susunan semua halaman, untuk sidebar dan menu di ponsel. */
export function createPageTree(deps: PageTreeDeps): PageTreeController {
  const { directory, actions, onExpandedChange, openList } = deps;
  const store = createStore<TreeState>({
    current: undefined,
    expanded: new Set(deps.expanded),
    uncapped: new Set(),
  });
  /** Letak catatan yang dibuka belum diketahui selama susunannya dimuat. */
  let isRevealed = true;
  let currentParent: ID | undefined;

  const expand = (ids: readonly ID[], isExpanded: boolean) => {
    const expanded = new Set(store.get().expanded);
    const before = expanded.size;
    for (const id of ids) {
      if (isExpanded) expanded.add(id);
      else expanded.delete(id);
    }
    if (expanded.size === before) return;
    store.set({ expanded });
    onExpandedChange([...expanded].filter((id) => directory.get(id)));
  };

  const reveal = () => {
    const { current } = store.get();
    if (current === undefined || !directory.get(current)) return;
    const ancestors = directory.tree().ancestorsOf(current);
    const parent = ancestors.at(-1)?.id;
    // Halaman yang dipindahkan dicari lagi; yang sengaja ditutup tidak dibuka lagi.
    if (isRevealed && parent === currentParent) return;
    isRevealed = true;
    currentParent = parent;
    expand(
      ancestors.map(({ id }) => id),
      true,
    );
  };

  directory.subscribe(() => {
    reveal();
    store.set({});
  });

  const row = (page: NoteEntry, name: string, depth: number): TemplateResult => {
    const { current, expanded } = store.get();
    const { id } = page;
    const title = titleOf(page);
    const children = directory.tree().childrenOf(id);
    const isExpanded = children.length > 0 && expanded.has(id);
    return html`
      <li>
        <div class="tree-row" style=${styleMap({ "--depth": String(depth) })}>
          ${
            children.length > 0
              ? html`<button
                  id="${name}-toggle-${id}"
                  class="tree-toggle"
                  type="button"
                  aria-expanded=${isExpanded ? "true" : "false"}
                  @click=${() => {
                    expand([id], !isExpanded);
                  }}
                >
                  ${chevronRightIcon}
                  <span class="visually-hidden">Halaman di dalam ${title}</span>
                </button>`
              : html`<span class="tree-toggle"></span>`
          }
          <a href="#/notes/${id}" aria-current=${id === current ? "page" : nothing}>
            ${title}
          </a>
          ${menuButton({
            id: `${name}-menu-${id}`,
            className: "tree-action",
            content: html`
              ${moreIcon}<span class="visually-hidden">Tindakan untuk ${title}</span>
            `,
            items: () => [
              ...actions.placeItems(page),
              ...actions.flagItems(page),
              actions.deleteItem(page, (ids) => {
                const { current: opened } = store.get();
                if (opened !== undefined && ids.includes(opened)) openList();
              }),
            ],
          })}
        </div>
        ${isExpanded ? level(children, id, name, depth + 1) : nothing}
      </li>
    `;
  };

  const level = (
    pages: readonly NoteEntry[],
    parentId: ID,
    name: string,
    depth: number,
  ): TemplateResult => {
    const { current, uncapped } = store.get();
    const isCapped = pages.length > MAX_SIBLINGS && !uncapped.has(parentId);
    const shown = isCapped
      ? pages.filter(({ id }, index) => index < MAX_SIBLINGS || id === current)
      : pages;
    return html`
      <ul class="tree-list" aria-labelledby=${depth === 0 ? `${name}-heading` : nothing}>
        ${repeat(
          shown,
          ({ id }) => id,
          (page) => row(page, name, depth),
        )}
        ${
          isCapped
            ? html`<li>
                <button
                  class="tree-more"
                  type="button"
                  @click=${() => {
                    store.set({ uncapped: new Set([...uncapped, parentId]) });
                  }}
                >
                  Tampilkan ${pages.length - shown.length} lainnya
                </button>
              </li>`
            : nothing
        }
      </ul>
    `;
  };

  return {
    mount: (root, name) =>
      mountView(root, store, () => {
        const { roots } = directory.tree();
        return html`
          <div class="tree-header">
            <span id="${name}-heading">Halaman</span>
            <button
              class="tree-action"
              type="button"
              title="Tambah halaman"
              @click=${() => {
                actions.create();
              }}
            >
              ${plusIcon}<span class="visually-hidden">Tambah halaman</span>
            </button>
          </div>
          ${roots.length > 0 ? level(roots, "", name, 0) : nothing}
        `;
      }),
    setCurrent(id) {
      if (id === store.get().current) return;
      isRevealed = false;
      store.set({ current: id });
      reveal();
    },
  };
}
