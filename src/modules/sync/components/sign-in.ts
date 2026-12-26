import { html, nothing, type TemplateResult } from "lit-html";
import { createStore } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { describeError } from "@/shared/error-message";
import { createView } from "@/shared/view";

export interface SignInState {
  isBusy: boolean;
  /** Kosong bila belum ada yang salah. */
  problem: string;
}

export const INITIAL_SIGN_IN: SignInState = { isBusy: false, problem: "" };

const togglePassword = ({ currentTarget }: Event): void => {
  const button = currentTarget as HTMLButtonElement;
  const input = button.form?.elements.namedItem("password") as HTMLInputElement;
  const isShown = input.type === "password";
  input.type = isShown ? "text" : "password";
  button.setAttribute("aria-pressed", String(isShown));
};

/** Hanya ada satu pemilik, jadi yang ditanyakan hanya kata sandinya. */
export const signInForm = (
  { isBusy, problem }: SignInState,
  onSubmit: (password: string) => void,
  cancelButton: TemplateResult | typeof nothing = nothing,
): TemplateResult => html`
  <form
    class="sign-in"
    @submit=${(event: SubmitEvent) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget as HTMLFormElement);
      if (!isBusy) onSubmit(data.get("password") as string);
    }}
  >
    <!-- Pengelola kata sandi menyimpan kata sandi di bawah nama ini. -->
    <input
      name="username"
      type="text"
      autocomplete="username"
      value="personal-workspace"
      readonly
      hidden
    />
    <div class="field">
      <label for="workspace-password">Kata sandi</label>
      <div class="password-row">
        <input
          class="input"
          id="workspace-password"
          name="password"
          type="password"
          autocomplete="current-password"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="go"
          required
          autofocus
          aria-invalid=${problem ? "true" : "false"}
          aria-describedby=${problem ? "password-problem" : nothing}
        />
        <button
          class="button"
          type="button"
          aria-pressed="false"
          @click=${togglePassword}
        >
          Tampilkan
        </button>
      </div>
      <p id="password-problem" class="field-hint" data-invalid>${problem}</p>
    </div>
    <div class="dialog-actions">
      ${cancelButton}
      <button
        class="button"
        data-variant="primary"
        type="submit"
        aria-disabled=${isBusy ? "true" : nothing}
      >
        ${isBusy ? "Memeriksa…" : "Masuk"}
      </button>
    </div>
  </form>
`;

/** Menjalankan `signIn` dan menampilkan kegagalannya di formulir. */
export async function submitPassword(
  password: string,
  signIn: (password: string) => Promise<void>,
  show: (state: SignInState) => void,
  root: HTMLElement,
): Promise<boolean> {
  show({ isBusy: true, problem: "" });
  try {
    await signIn(password);
    show(INITIAL_SIGN_IN);
    return true;
  } catch (error) {
    show({ isBusy: false, problem: describeError(error) });
    // Pesannya dibacakan sebagai keterangan kolom ini.
    const input = root.querySelector<HTMLInputElement>("#workspace-password");
    input?.focus();
    input?.select();
    return false;
  }
}

/** Meminta kata sandi lagi di atas halaman yang sedang terbuka. */
export async function askToSignIn(
  signIn: (password: string) => Promise<void>,
): Promise<void> {
  const store = createStore<SignInState>(INITIAL_SIGN_IN);
  let unmount: (() => void) | undefined;
  await openDialog<never>((dialog, close) => {
    const submit = async (password: string) => {
      const show = (state: SignInState) => {
        store.set(state);
        view.flush();
      };
      if (await submitPassword(password, signIn, show, dialog)) close();
    };
    const cancel = html`
      <button
        class="button"
        type="button"
        @click=${() => {
          close();
        }}
      >
        Batal
      </button>
    `;
    const view = createView(
      dialog,
      store,
      (state) => html`
        <h1>Masuk ke server</h1>
        ${signInForm(state, (password) => void submit(password), cancel)}
      `,
    );
    unmount = view.unmount;
  }).finally(() => unmount?.());
}
