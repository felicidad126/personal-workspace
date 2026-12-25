import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { createStore } from "@/core/utilities";
import { emptyState } from "@/shared/components/empty-state";
import { moreIcon } from "@/shared/components/icons";
import { menuButton } from "@/shared/components/menu";
import { pageHeader } from "@/shared/components/page-header";
import { keepLoaded } from "@/shared/live-data";
import { mountView, type Unmount } from "@/shared/view";
import type { DatabaseSummary } from "../services/database-service";
import { askDatabaseName, databaseMenuItems } from "./database-actions";
import { countOf, type DatabaseUiDeps } from "./database-ui";

interface DatabasesPageState {
  /** `undefined` sampai pemuatan pertama selesai. */
  summaries: DatabaseSummary[] | undefined;
}

export function mountDatabasesPage(
  root: HTMLElement,
  { databases, events, onError }: DatabaseUiDeps,
  openDatabase: (id: ID) => void,
): Unmount {
  const store = createStore<DatabasesPageState>({ summaries: undefined });

  const create = async () => {
    const name = await askDatabaseName();
    if (name !== undefined) openDatabase((await databases.create(name)).id);
  };

  const listItem = ({ database, recordCount }: DatabaseSummary): TemplateResult => html`
    <li class="note-item">
      <div class="note-summary">
        <a href="#/databases/${database.id}">${database.name}</a>
        <p class="note-meta">
          <span>${countOf(recordCount, "baris")}</span>
          <span>${countOf(database.properties.length, "kolom")}</span>
        </p>
      </div>
      ${menuButton({
        id: `database-menu-${database.id}`,
        className: "icon-button",
        content: html`
          ${moreIcon}<span class="visually-hidden">Tindakan untuk ${database.name}</span>
        `,
        items: databaseMenuItems(database, {
          databases,
          recordCount: () => recordCount,
          onError,
        }),
      })}
    </li>
  `;

  const results = (summaries: DatabaseSummary[] | undefined) => {
    if (!summaries) return nothing;
    if (summaries.length === 0) {
      return emptyState({
        title: "Belum ada database",
        description:
          "Database adalah tabel dengan kolom yang Anda tentukan sendiri, misalnya daftar buku atau inventaris.",
      });
    }
    return html`
      <ul class="note-list">
        ${repeat(summaries, ({ database }) => database.id, listItem)}
      </ul>
    `;
  };

  const unmount = mountView(
    root,
    store,
    ({ summaries }) => html`
      <div class="page">
        ${pageHeader("Databases")}
        <button
          class="button"
          data-variant="primary"
          type="button"
          @click=${() => {
            create().catch(onError);
          }}
        >
          Database baru
        </button>
        ${results(summaries)}
      </div>
    `,
  );
  const stopLoading = keepLoaded(
    events,
    ["database.saved", "database.deleted", "record.saved", "record.deleted"],
    async () => {
      store.set({ summaries: await databases.list() });
    },
    onError,
  );
  return () => {
    stopLoading();
    unmount();
  };
}
