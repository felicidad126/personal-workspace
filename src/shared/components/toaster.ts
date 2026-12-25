import { html, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

export interface Toaster {
  /** Menampilkan pesan sampai ditutup pengguna. Pesan yang masih tampil tidak digandakan. */
  show: (message: string) => void;
}

interface Announcer {
  ariaNotify?: (message: string, options?: { priority: "high" | "normal" }) => void;
}

/** Memasang area notifikasi di `parent`. Cukup dipanggil sekali per dokumen. */
export function mountToaster(parent: HTMLElement): Toaster {
  let messages: string[] = [];
  let focusBeforeRegion: HTMLElement | undefined;

  const region = document.createElement("div");
  region.className = "toast-region";
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", "Notifikasi");
  // Top layer membuat toast tetap terlihat di atas konten lain. Tanpa dukungan popover,
  // posisi fixed dari CSS sudah cukup.
  region.setAttribute("popover", "manual");

  const liveRegion = document.createElement("div");
  liveRegion.className = "visually-hidden";
  liveRegion.setAttribute("aria-live", "assertive");

  parent.append(region, liveRegion);

  region.addEventListener("focusin", ({ relatedTarget }) => {
    if (relatedTarget instanceof HTMLElement && !region.contains(relatedTarget)) {
      focusBeforeRegion = relatedTarget;
    }
  });

  const announce = (message: string) => {
    const announcer = document as Announcer;
    if (announcer.ariaNotify) announcer.ariaNotify(message, { priority: "high" });
    else liveRegion.textContent = message;
  };

  const draw = () => {
    render(
      html`<ul>
        ${repeat(
          messages,
          (message) => message,
          (message) => html`
            <li class="toast">
              <p>${message}</p>
              <button
                class="toast-close"
                type="button"
                @click=${() => {
                  dismiss(message);
                }}
              >
                Tutup
              </button>
            </li>
          `,
        )}
      </ul>`,
      region,
    );
    if ("showPopover" in region) region.togglePopover(messages.length > 0);
  };

  const dismiss = (message: string) => {
    const index = messages.indexOf(message);
    messages = messages.filter((other) => other !== message);
    draw();
    const buttons = region.querySelectorAll<HTMLElement>(".toast-close");
    (buttons[Math.min(index, buttons.length - 1)] ?? focusBeforeRegion)?.focus();
  };

  return {
    show(message) {
      if (messages.includes(message)) return;
      messages = [...messages, message];
      draw();
      announce(message);
    },
  };
}
