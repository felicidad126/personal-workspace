import { html, nothing, type TemplateResult } from "lit-html";
import type { ID } from "@/core/types";
import { createStore } from "@/core/utilities";
import { backIcon, moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { keepLoaded } from "@/shared/live-data";
import { createView, type Unmount } from "@/shared/view";
import type { ViewConfig } from "../model/view-config";
import { valuesMatching } from "../model/view-query";
import type { EditingCell } from "./cell-editor";
import { columnMenuItems } from "./column-menu";
import { dataGrid } from "./data-grid";
import { databaseMenuItems } from "./database-actions";
import type { DatabaseUiDeps } from "./database-ui";
import { createGridController } from "./grid-controller";
import { ensureEntry } from "./grid-navigation";
import {
  arrange,
  summaryOf,
  withValue,
  type LoadedDatabase,
  totalsOf,
} from "./loaded-database";
import { openPropertyForm } from "./property-form";
import { rowMenuItems } from "./row-menu";
import { deleteProperty } from "./schema-confirm";
import { tableTools } from "./table-tools";

interface DatabasePageState {
  phase: "loading" | "ready" | "missing";
  loaded: LoadedDatabase | undefined;
  editing: EditingCell | undefined;
}

export interface DatabasePageDeps extends DatabaseUiDeps {
  openList: () => void;
  onTitleChange: (title: string) => void;
  notify: (message: string) => void;
}

const HEADINGS: Record<DatabasePageState["phase"], string> = {
  loading: "Memuat tabel",
  ready: "",
  missing: "Tabel tidak ditemukan",
};

export function mountDatabasePage(
  root: HTMLElement,
  id: ID,
  deps: DatabasePageDeps,
): Unmount {
  const { databases, schema, records, views, events, notify, onError } = deps;
  const store = createStore<DatabasePageState>({
    phase: "loading",
    loaded: undefined,
    editing: undefined,
  });

  const load = async () => {
    const database = await databases.get(id);
    if (!database) {
      deps.onTitleChange(HEADINGS.missing);
      store.set({ phase: "missing", loaded: undefined, editing: undefined });
      return;
    }
    const [view, rows] = await Promise.all([views.getTable(id), records.list(database)]);
    deps.onTitleChange(database.name);
    const loaded = arrange(database, view, rows);
    const { editing } = store.get();
    const isGone =
      editing &&
      !(
        loaded.visibleRows.some((row) => row.id === editing.rowId) &&
        loaded.columns.some((column) => column.id === editing.property.id)
      );
    if (isGone) {
      notify(
        `Sel “${editing.property.name}” yang sedang Anda isi tidak lagi tampil karena perubahan di tab lain. Isiannya tidak disimpan.`,
      );
    }
    store.set({ phase: "ready", loaded, ...(isGone && { editing: undefined }) });
  };

  const run = (action: () => Promise<unknown>) => () => {
    action().catch(onError);
  };
  const updateView = async (changes: Partial<ViewConfig>) => {
    const { loaded } = store.get();
    if (loaded) await views.update(loaded.view.id, changes);
  };

  const grid = createGridController({
    rows: () => store.get().loaded?.rows ?? [],
    columns: () => store.get().loaded?.columns ?? [],
    editing: () => store.get().editing,
    setEditing: (editing) => {
      store.set({ editing });
    },
    flush: () => {
      page.flush();
    },
    save: async (row, propertyId, value) => {
      const { loaded } = store.get();
      if (loaded) {
        // Ditampilkan lebih dulu, agar nilai lama tidak berkedip selama penyimpanan.
        store.set({ loaded: withValue(loaded, row, propertyId, value) });
        // Bila dibatalkan sebelum sempat digambar, tabel menganggap barisnya tidak berubah,
        // dan kotak centang yang diklik tetap menampilkan nilai yang gagal disimpan.
        page.flush();
      }
      try {
        await records.setValue(row.id, propertyId, value);
        return true;
      } catch (error) {
        onError(error);
        await load();
        return false;
      }
    },
    onRejected: notify,
    onError,
  });

  const addRow = run(async () => {
    const { loaded } = store.get();
    if (!loaded) return;
    const values = valuesMatching(loaded.view.filters, loaded.database.properties);
    const rowId = await records.create(id, values);
    await load();
    page.flush();
    if (store.get().loaded?.visibleRows.some((row) => row.id === rowId)) {
      grid.startRow(rowId);
    } else {
      notify("Baris baru ditambahkan, tetapi tidak cocok dengan filter yang aktif.");
    }
  });

  const table = (loaded: LoadedDatabase, editing: EditingCell | undefined) => {
    const { database, view, columns, visibleRows } = loaded;
    return dataGrid(
      {
        columns,
        rows: visibleRows,
        totals: totalsOf(loaded),
        sorts: view.sorts,
        editing,
        rowMenu: (rowId) => {
          const current = store.get().loaded;
          return current ? rowMenuItems(current, rowId, records, onError) : [];
        },
        columnMenu: (property) =>
          columnMenuItems(property, view, database.properties.length === 1, {
            edit: run(() => openPropertyForm(schema, database, property)),
            remove: run(() => deleteProperty(schema, id, property)),
            updateView: (changes) => {
              updateView(changes).catch(onError);
            },
          }),
      },
      grid.listeners,
    );
  };

  const template = ({
    phase,
    loaded,
    editing,
  }: DatabasePageState): TemplateResult => html`
    <div class="page database-page">
      <div class="note-bar">
        <a class="back-link" href="#/databases">${backIcon} Semua tabel</a>
        ${
          loaded
            ? html`
                <div class="bar-end">
                  ${menuButton({
                    id: "database-menu",
                    className: "icon-button",
                    content: html`
                      ${moreIcon}
                      <span class="visually-hidden">Tindakan untuk tabel ini</span>
                    `,
                    items: databaseMenuItems(loaded.database, {
                      databases,
                      recordCount: () => store.get().loaded?.rows.length ?? 0,
                      onError,
                      onDeleted: deps.openList,
                    }),
                  })}
                </div>
              `
            : nothing
        }
      </div>
      <header class="page-header">
        <h1
          id="database-title"
          class=${phase === "loading" ? "visually-hidden" : "project-title"}
          tabindex="-1"
        >
          ${loaded?.database.name ?? HEADINGS[phase]}
        </h1>
        ${phase === "missing" ? html`<p>Tabel ini mungkin sudah dihapus.</p>` : nothing}
      </header>
      ${
        loaded
          ? html`
              ${tableTools(loaded, {
                addRow,
                addColumn: run(() => openPropertyForm(schema, loaded.database)),
                update: updateView,
                onError,
              })}
              ${table(loaded, editing)}
              <p role="status" class="field-hint">${summaryOf(loaded)}</p>
              <p id="grid-help" class="field-hint keyboard-help">
                Panah untuk berpindah sel, Enter untuk mengubah, Escape untuk membatalkan,
                Delete untuk mengosongkan.
              </p>
            `
          : nothing
      }
    </div>
  `;

  const page = createView(root, store, template, () => {
    const element = root.querySelector<HTMLTableElement>(".data-table");
    if (element) ensureEntry(element);
  });
  const stopLoading = keepLoaded(
    events,
    [
      "database.saved",
      "database.deleted",
      "record.saved",
      "record.deleted",
      "view.saved",
    ],
    load,
    onError,
  );
  return () => {
    grid.finish();
    stopLoading();
    page.unmount();
  };
}
