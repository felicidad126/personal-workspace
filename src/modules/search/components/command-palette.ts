import { html, nothing, render, type TemplateResult } from "lit-html";
import { createStore, debounce } from "@/core/utilities";
import { openDialog } from "@/shared/components/dialog";
import { closeIcon, searchIcon } from "@/shared/components/icons";
import type { SearchHit } from "../model/search-document";
import { highlight, indexTermsOf, wordsOf } from "../model/search-text";
import type { SearchService } from "../services/search-service";
import { hitFacts, hitTitle, marked, TYPE_ICONS } from "./search-ui";

const MAX_HITS = 7;
const ANNOUNCE_DELAY_MS = 600;

export interface PaletteCommand {
  id: string;
  label: string;
  icon: TemplateResult;
  /** Kata lain yang menemukan perintah ini. */
  keywords?: string;
  /**
   * Perintah yang memakai teks yang diketik, misalnya sebagai judul. Selalu ditawarkan.
   * Tanpa ini, perintah hanya muncul bila namanya cocok.
   */
  takesText?: boolean;
  /** `text` kosong bila yang diketik adalah nama perintahnya. */
  run: (text: string) => void;
}

export interface CommandPaletteDeps {
  search: SearchService;
  commands: readonly PaletteCommand[];
  openHit: (hit: SearchHit) => void;
  openResults: (text: string) => void;
  onError: (error: unknown) => void;
}

interface PaletteItem {
  id: string;
  icon: TemplateResult;
  content: TemplateResult | string;
  run: () => void;
}

interface PaletteGroup {
  label: string;
  items: PaletteItem[];
}

interface PaletteState {
  text: string;
  words: string[];
  hits: SearchHit[];
  total: number;
  /** `undefined` memilih baris pertama. */
  activeId: string | undefined;
  announcement: string;
}

/** Mencari dan menjalankan perintah dari keyboard. Selesai setelah palet ditutup. */
export async function openCommandPalette(deps: CommandPaletteDeps): Promise<void> {
  const { search, onError } = deps;
  const store = createStore<PaletteState>({
    text: "",
    words: [],
    hits: [],
    total: 0,
    activeId: undefined,
    announcement: "",
  });
  const announce = debounce((announcement: string) => {
    store.set({ announcement });
  }, ANNOUNCE_DELAY_MS);
  /** Bisa mendahului `text` di `store`, yang baru diganti setelah hasilnya tiba. */
  let typedText = "";
  let latestRun = 0;
  let pending = Promise.resolve();

  const runSearch = async (text: string) => {
    const current = ++latestRun;
    const words = [...new Set(wordsOf(text))];
    const { hits, counts } = await search.query({ text, limit: MAX_HITS });
    if (current !== latestRun) return;
    const total = counts.note + counts.task + counts.project;
    // Kata, hasil, dan perintah diganti bersamaan, agar daftar tidak berkedip.
    store.set({ text, words, hits, total, activeId: undefined });
    if (words.length > 0) announce(total > 0 ? `${total} hasil` : "Tidak ada hasil");
  };

  // Tindakan dijalankan setelah palet tertutup, sehingga bebas berpindah halaman atau
  // membuka dialog lain.
  const action = await openDialog<() => void>(
    (dialog, close) => {
      const items = () => groupsOf(store.get(), deps).flatMap((group) => group.items);
      const activeIn = (all: readonly PaletteItem[]) =>
        all.find(({ id }) => id === store.get().activeId) ?? all[0];

      /**
       * Panah dan Enter yang ditekan segera setelah mengetik berlaku untuk hasil ketikan itu.
       * Pencarian yang ditunggu bisa digantikan yang lebih baru, misalnya saat index selesai.
       */
      const settled = async () => {
        let awaited: Promise<void>;
        do {
          awaited = pending;
          await awaited;
        } while (awaited !== pending);
      };
      const move = async (step: number) => {
        await settled();
        const all = items();
        const active = activeIn(all);
        if (!active) return;
        const index = (all.indexOf(active) + step + all.length) % all.length;
        store.set({ activeId: all[index]?.id });
        dialog
          .querySelector('[aria-selected="true"]')
          ?.scrollIntoView({ block: "nearest" });
      };
      const runActive = async () => {
        await settled();
        const active = activeIn(items());
        if (active) close(active.run);
      };
      const onKeydown = (event: KeyboardEvent) => {
        // Enter dan panah milik IME selama kata masih disusun.
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari hanya memberi 229
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "ArrowDown") move(1).catch(onError);
        else if (event.key === "ArrowUp") move(-1).catch(onError);
        else if (event.key === "Enter") runActive().catch(onError);
        else return;
        event.preventDefault();
      };
      const onInput = ({ currentTarget }: Event) => {
        typedText = (currentTarget as HTMLInputElement).value;
        pending = runSearch(typedText).catch((error: unknown) => {
          onError(error);
        });
      };

      const draw = () => {
        const state = store.get();
        const groups = groupsOf(state, deps);
        const active = activeIn(groups.flatMap((group) => group.items));
        render(
          html`
            <h1 class="visually-hidden">Cari dan jalankan perintah</h1>
            <div class="palette-field">
              ${searchIcon}
              <input
                type="text"
                role="combobox"
                aria-label="Cari atau ketik perintah"
                aria-expanded="true"
                aria-controls="palette-list"
                aria-autocomplete="list"
                aria-activedescendant=${active ? `palette-${active.id}` : nothing}
                placeholder="Cari atau ketik perintah"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint="go"
                maxlength="200"
                autofocus
                @input=${onInput}
                @keydown=${onKeydown}
              />
              <button
                class="icon-button"
                type="button"
                @click=${() => {
                  close();
                }}
              >
                ${closeIcon}<span class="visually-hidden">Tutup</span>
              </button>
            </div>
            <div
              id="palette-list"
              class="palette-list"
              role="listbox"
              aria-label="Hasil dan perintah"
            >
              ${groups.map((group, index) =>
                groupTemplate(group, index, active, (item) => {
                  close(item.run);
                }),
              )}
            </div>
            ${
              search.state.get().isIndexing && state.words.length > 0
                ? html`<p class="palette-note">
                    Data masih disiapkan; hasil bisa belum lengkap.
                  </p>`
                : nothing
            }
            <p role="status" class="visually-hidden">${state.announcement}</p>
          `,
          dialog,
        );
      };
      draw();
      const stopDrawing = store.subscribe(draw);
      const stopWatching = search.state.subscribe(() => {
        if (!typedText) return;
        const { text, activeId } = store.get();
        pending = runSearch(typedText)
          .then(() => {
            // Pilihan pengguna tidak berpindah hanya karena index bertambah.
            if (text === typedText) store.set({ activeId });
          })
          .catch(onError);
      });
      dialog.addEventListener("close", () => {
        latestRun += 1;
        announce.cancel();
        stopDrawing();
        stopWatching();
      });
    },
    { className: "dialog palette", closeOnOutsideClick: true },
  );
  action?.();
}

function groupsOf(
  { text, words, hits, total }: PaletteState,
  { commands, openHit, openResults }: CommandPaletteDeps,
): PaletteGroup[] {
  const title = text.trim();
  const results: PaletteItem[] = hits.map((hit) => ({
    id: hit.id,
    icon: TYPE_ICONS[hit.type],
    content: html`
      <span class="palette-title">${marked(hitTitle(hit), words)}</span>
      ${
        // Tanpa ini, tidak terlihat mengapa judul yang tidak memuat kata itu ditemukan.
        hit.excerpt && !highlight(hitTitle(hit), words).some(({ isMatch }) => isMatch)
          ? html`<span class="palette-excerpt">${marked(hit.excerpt, words)}</span>`
          : nothing
      }
      <span class="note-meta">${hitFacts(hit, words)}</span>
    `,
    run: () => {
      openHit(hit);
    },
  }));
  if (total > hits.length) {
    results.push({
      id: "all-results",
      icon: searchIcon,
      content: `Lihat semua ${total} hasil`,
      run: () => {
        openResults(title);
      },
    });
  }

  /** Perintah yang namanya cocok; sisanya memakai teks yang diketik. */
  const named: PaletteItem[] = [];
  const withText: PaletteItem[] = [];
  for (const command of commands) {
    const { id, icon, label, keywords = "", takesText, run } = command;
    const terms = indexTermsOf(`${label} ${keywords}`);
    const isNamed = words.every((word) => terms.some((term) => term.startsWith(word)));
    if (!isNamed && !takesText) continue;
    (isNamed ? named : withText).push({
      id: `command-${id}`,
      icon,
      content: isNamed ? label : html`<span>${label}: <strong>${title}</strong></span>`,
      run: () => {
        run(isNamed ? "" : title);
      },
    });
  }

  return [
    { label: "Hasil", items: results },
    { label: "Perintah", items: [...named, ...withText] },
  ].filter(({ items }) => items.length > 0);
}

const groupTemplate = (
  { label, items }: PaletteGroup,
  index: number,
  active: PaletteItem | undefined,
  onChoose: (item: PaletteItem) => void,
): TemplateResult => html`
  <div role="group" aria-labelledby="palette-group-${index}">
    <p id="palette-group-${index}" class="palette-label" role="presentation">${label}</p>
    ${items.map(
      (item) => html`
        <div
          id="palette-${item.id}"
          class="palette-item"
          role="option"
          aria-selected=${item.id === active?.id ? "true" : "false"}
          @mousedown=${(event: MouseEvent) => {
            // Fokus tetap di isian, sehingga keyboard masih berlaku setelah klik dibatalkan.
            event.preventDefault();
          }}
          @click=${() => {
            onChoose(item);
          }}
        >
          ${item.icon}
          <span class="palette-content">${item.content}</span>
        </div>
      `,
    )}
  </div>
`;
