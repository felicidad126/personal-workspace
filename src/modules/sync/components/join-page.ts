import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { progressBar } from "@/shared/components/progress-bar";
import { describeError } from "@/shared/error-message";
import { createView } from "@/shared/view";
import { INITIAL_SIGN_IN, signInForm, submitPassword, type SignInState } from "./sign-in";

export interface JoinActions {
  /** Perangkat ini sudah berisi catatan sebelum terhubung. */
  hasLocalData: boolean;
  isSignedIn: () => Promise<boolean>;
  signIn: (password: string) => Promise<void>;
  join: (onProgress: (rows: number) => void) => Promise<void>;
}

interface JoinState extends SignInState {
  step: "connecting" | "sign-in" | "downloading" | "failed";
  rows: number;
}

/** Halaman pertama di perangkat yang belum terhubung. Selesai setelah datanya diunduh. */
export function joinServer(root: HTMLElement, actions: JoinActions): Promise<void> {
  const store = createStore<JoinState>({
    step: "connecting",
    rows: 0,
    ...INITIAL_SIGN_IN,
  });

  return new Promise((resolve) => {
    const goTo = (state: Partial<JoinState>) => {
      store.set(state);
      view.flush();
      const target = state.step === "sign-in" ? "#workspace-password" : "h1";
      root.querySelector<HTMLElement>(target)?.focus();
    };
    const run = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        console.error(error);
        goTo({ step: "failed", problem: describeError(error) });
      }
    };
    const download = async () => {
      goTo({ step: "downloading", rows: 0 });
      await actions.join((rows) => {
        store.set({ rows });
      });
      view.unmount();
      resolve();
    };
    const start = () =>
      run(async () => {
        if (await actions.isSignedIn()) await download();
        else goTo({ step: "sign-in", problem: "" });
      });
    const submit = (password: string) =>
      run(async () => {
        const show = (state: SignInState) => {
          store.set(state);
          view.flush();
        };
        if (await submitPassword(password, actions.signIn, show, root)) await download();
      });

    const body = (state: JoinState): TemplateResult => {
      switch (state.step) {
        case "connecting":
          return html`<div class="startup">${heading("Menghubungi server…")}</div>`;
        case "sign-in":
          return html`
            ${heading(
              "Masuk ke workspace Anda",
              "Pakai kata sandi yang dibuat di server. Setelah masuk, semua data disalin ke perangkat ini agar tetap dapat dipakai tanpa sambungan.",
            )}
            ${signInForm(state, (password) => void submit(password))}
            ${
              actions.hasLocalData
                ? html`<p>
                    Catatan yang sudah ada di browser ini akan digabung dengan data di
                    server.
                  </p>`
                : nothing
            }
          `;
        case "downloading":
          return html`
            ${heading("Menyalin data ke perangkat ini")}
            ${progressBar(
              state.rows > 0 ? `${state.rows} data diterima` : "Menunggu data",
              undefined,
            )}
          `;
        case "failed":
          return html`
            ${heading("Belum dapat terhubung", state.problem)}
            <button
              class="button"
              data-variant="primary"
              type="button"
              @click=${() => {
                goTo({ step: "connecting" });
                void start();
              }}
            >
              Coba lagi
            </button>
          `;
      }
    };
    const view = createView(
      root,
      store,
      (state) => html`<main class="page join-page">${body(state)}</main>`,
    );
    void start();
  });
}

const heading = (title: string, message?: string): TemplateResult => html`
  <header class="page-header">
    <h1 tabindex="-1">${title}</h1>
    ${message ? html`<p>${message}</p>` : nothing}
  </header>
`;
