import { html, nothing, type TemplateResult } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { ID } from "@/core/types";
import { createStore, debounce } from "@/core/utilities";
import { emptyState } from "@/shared/components/empty-state";
import { pageHeader } from "@/shared/components/page-header";
import { segmented } from "@/shared/components/segmented";
import { mountView, type Unmount } from "@/shared/view";
import { SEARCH_TYPES, type SearchHit, type SearchType } from "../model/search-document";
import { wordsOf } from "../model/search-text";
import type { SearchService } from "../services/search-service";
import { readSearchLocation, searchHref, type SearchLocation } from "./search-location";
import { hitFacts, hitTitle, marked, TYPE_ICONS, TYPE_LABELS } from "./search-ui";

const PAGE_SIZE = 50;
/** Jumlah hasil baru dibacakan setelah pengguna berhenti mengetik. */
const ANNOUNCE_DELAY_MS = 600;

export interface SearchPageDeps {
  search: SearchService;
  /** Tugas dibuka sebagai panel, karena tidak punya halaman sendiri. */
  openTask: (id: ID) => void;
  onError: (error: unknown) => void;
}

interface SearchPageState extends SearchLocation {
  limit: number;
  isIndexing: boolean;
  /** Kata yang menghasilkan `hits`, untuk penanda. */
  words: string[];
  /** `undefined` sampai pencarian pertama selesai, dan selama belum ada kata kunci. */
  hits: SearchHit[] | undefined;
  counts: Record<SearchType, number>;
  announcement: string;
}

const NO_COUNTS: Record<SearchType, number> = { note: 0, task: 0, project: 0 };

export function mountSearchPage(root: HTMLElement, deps: SearchPageDeps): Unmount {
  const { search, openTask, onError } = deps;
  const store = createStore<SearchPageState>({
    ...readSearchLocation(location.hash),
    limit: PAGE_SIZE,
    isIndexing: search.state.get().isIndexing,
    words: [],
    hits: undefined,
    counts: NO_COUNTS,
    announcement: "",
  });
  let latestRun = 0;

  const announce = debounce((announcement: string) => {
    store.set({ announcement });
  }, ANNOUNCE_DELAY_MS);

  const run = async () => {
    const current = ++latestRun;
    const { text, type, limit } = store.get();
    const words = [...new Set(wordsOf(text))];
    if (words.length === 0) {
      store.set({ words, hits: undefined, counts: NO_COUNTS });
      announce("");
      return;
    }
    const { hits, counts } = await search.query({ text, limit, ...(type && { type }) });
    // Pengguna sudah mengetik lagi; hanya jawaban terakhir yang ditampilkan.
    if (current !== latestRun) return;
    store.set({ words, hits, counts });
    const count = totalOf(counts, type);
    announce(count > 0 ? `${count} hasil` : "Tidak ada hasil");
  };
  const refresh = () => {
    run().catch(onError);
  };
  const change = (changes: Partial<SearchLocation>) => {
    store.set({ ...changes, limit: PAGE_SIZE });
    history.replaceState(null, "", searchHref(store.get()));
    refresh();
  };
  const followLocation = () => {
    const next = readSearchLocation(location.hash);
    const { text, type } = store.get();
    if (next.text === text && next.type === type) return;
    store.set({ ...next, limit: PAGE_SIZE });
    refresh();
  };

  const listItem = (hit: SearchHit, words: string[]): TemplateResult => {
    const { id, type, excerpt } = hit;
    const title = marked(hitTitle(hit), words);
    return html`
      <li class="note-item">
        <span class="result-icon">${TYPE_ICONS[type]}</span>
        <div class="note-summary">
          ${
            type === "task"
              ? html`
                  <button
                    id="result-${id}"
                    class="result-button"
                    type="button"
                    @click=${() => {
                      openTask(id);
                    }}
                  >
                    ${title}
                  </button>
                `
              : html`<a href="#/${type === "note" ? "notes" : "projects"}/${id}"
                  >${title}</a
                >`
          }
          ${excerpt ? html`<p class="note-excerpt">${marked(excerpt, words)}</p>` : nothing}
          <p class="note-meta">${hitFacts(hit, words)}</p>
        </div>
      </li>
    `;
  };

  const results = (state: SearchPageState): TemplateResult | typeof nothing => {
    const { hits, words, counts, type, limit, text, isIndexing } = state;
    if (words.length === 0) {
      return html`
        <p class="field-hint">
          Cari di judul, isi, dan tag catatan, serta di tugas dan proyek.
        </p>
      `;
    }
    if (!hits) return nothing;
    const count = totalOf(counts, type);
    if (count === 0) {
      if (isIndexing) return nothing;
      return emptyState({
        title: `Tidak ada hasil untuk “${text.trim()}”`,
        description: type
          ? `Tidak ada ${TYPE_LABELS[type].toLowerCase()} yang cocok. Coba tampilkan semua jenis.`
          : "Coba kata yang lebih pendek atau ejaan lain.",
      });
    }
    return html`
      <ul class="note-list card">
        ${repeat(
          hits,
          ({ id }) => id,
          (hit) => listItem(hit, words),
        )}
      </ul>
      ${
        count > hits.length
          ? html`
              <button
                class="button"
                type="button"
                @click=${() => {
                  store.set({ limit: limit + PAGE_SIZE });
                  refresh();
                }}
              >
                Tampilkan lebih banyak (${count - hits.length} lagi)
              </button>
            `
          : nothing
      }
    `;
  };

  const unmount = mountView(
    root,
    store,
    (state) => html`
      <div class="page">
        ${pageHeader("Cari")}
        <form
          role="search"
          class="search-form"
          @submit=${(event: SubmitEvent) => {
            event.preventDefault();
          }}
        >
          <input
            id="search-input"
            class="input"
            type="search"
            aria-label="Kata kunci"
            placeholder="Kata kunci"
            autocomplete="off"
            enterkeyhint="search"
            .value=${state.text}
            @input=${({ currentTarget }: Event) => {
              change({ text: (currentTarget as HTMLInputElement).value });
            }}
          />
        </form>
        ${
          state.words.length > 0
            ? html`
                <div class="filters">
                  ${segmented<SearchType | "all">({
                    label: "Jenis",
                    options: [
                      { value: "all", label: `Semua ${totalOf(state.counts)}` },
                      ...SEARCH_TYPES.map((type) => ({
                        value: type,
                        label: `${TYPE_LABELS[type]} ${state.counts[type]}`,
                      })),
                    ],
                    value: state.type ?? "all",
                    onChange: (type) => {
                      change({ type: type === "all" ? undefined : type });
                    },
                  })}
                </div>
              `
            : nothing
        }
        ${
          state.isIndexing && state.words.length > 0
            ? html`<p class="field-hint">
                Data masih disiapkan; hasil bisa belum lengkap.
              </p>`
            : nothing
        }
        ${results(state)}
        <p role="status" class="visually-hidden">${state.announcement}</p>
      </div>
    `,
  );

  refresh();
  const unsubscribe = search.state.subscribe(({ isIndexing }) => {
    store.set({ isIndexing });
    refresh();
  });
  window.addEventListener("hashchange", followLocation);
  if (!store.get().text) {
    // Setelah router memfokuskan judul; tanpa kata kunci, langkah berikutnya pasti mengetik.
    requestAnimationFrame(() => {
      root.querySelector<HTMLElement>("#search-input")?.focus();
    });
  }

  return () => {
    window.removeEventListener("hashchange", followLocation);
    announce.cancel();
    unsubscribe();
    latestRun += 1;
    unmount();
  };
}

const totalOf = (counts: Record<SearchType, number>, type?: SearchType): number =>
  type ? counts[type] : counts.note + counts.task + counts.project;
