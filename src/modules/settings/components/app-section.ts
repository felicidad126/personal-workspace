import { html, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { formatDateTime } from "@/shared/format";
import { mountView, type Unmount } from "@/shared/view";
import { isManualInstall, type InstallMethod } from "../model/app-installer";
import type { OfflineAccess, OfflineStatus } from "../model/offline-access";
import type { InstallService } from "../services/install-service";
import { installGuide } from "./install-guide";

export interface AppSectionDeps {
  install: InstallService;
  offline: OfflineAccess;
  appVersion: string;
  /** Commit yang dibangun, bila diketahui. */
  commit: { id: string; date: number } | undefined;
  /** Datanya juga ada di server, bukan hanya di perangkat ini. */
  isShared: boolean;
  onError: (error: unknown) => void;
}

const OFFLINE_TEXTS: Record<OfflineStatus, { label: string; explanation: string }> = {
  ready: { label: "Siap", explanation: "Aplikasi ini dapat dibuka tanpa internet." },
  preparing: {
    label: "Menyiapkan",
    explanation: "File aplikasi masih diunduh. Tetap terhubung ke internet sebentar.",
  },
  unavailable: {
    label: "Belum tersedia",
    explanation:
      "Browser ini tidak menyimpan file aplikasi, jadi membukanya tetap memerlukan internet.",
  },
};

const installDetails = (
  method: InstallMethod,
  isShared: boolean,
  onInstall: () => void,
): TemplateResult => {
  if (isManualInstall(method)) return installGuide(method, isShared);
  switch (method) {
    case "installed":
      return html`<strong>Terpasang</strong>`;
    case "prompt":
      return html`
        <p>Pasang agar aplikasi ini punya ikon dan jendelanya sendiri.</p>
        <button class="button" type="button" @click=${onInstall}>Pasang aplikasi</button>
      `;
    case "unavailable":
      return html`
        <p>Browser ini tidak menawarkan pemasangan, atau aplikasinya sudah terpasang.</p>
      `;
  }
};

/** Kesiapan offline, pemasangan aplikasi, dan versi. */
export function mountAppSection(
  root: HTMLElement,
  { install, offline, appVersion, commit, isShared, onError }: AppSectionDeps,
): Unmount {
  const read = () => ({ method: install.method, offline: offline.status });
  const store = createStore(read());
  const refresh = () => {
    store.set(read());
  };
  const subscriptions = [install.subscribe(refresh), offline.subscribe(refresh)];

  const unmount = mountView(
    root,
    store,
    (state) => html`
      <h2>Aplikasi</h2>
      <dl class="details">
        <div>
          <dt>Pemakaian tanpa internet</dt>
          <dd>
            <strong>${OFFLINE_TEXTS[state.offline].label}</strong>
            <p>${OFFLINE_TEXTS[state.offline].explanation}</p>
          </dd>
        </div>
        <div>
          <dt>Pemasangan</dt>
          <dd class="install-details">
            ${installDetails(state.method, isShared, () => {
              install.install().catch(onError);
            })}
          </dd>
        </div>
        <div>
          <dt>Versi</dt>
          <dd>
            <strong>${appVersion}</strong>
            ${commit && html`<p>Commit ${commit.id}, ${formatDateTime(commit.date)}</p>`}
          </dd>
        </div>
      </dl>
    `,
  );

  return () => {
    for (const unsubscribe of subscriptions) unsubscribe();
    unmount();
  };
}
