// @vitest-environment happy-dom
import { html } from "lit-html";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "@/core/utilities";
import { openCommandPalette } from "@/modules/search/components/command-palette";
import type { SearchHit, SearchQuery } from "@/modules/search/model/search-document";
import type {
  SearchService,
  SearchState,
} from "@/modules/search/services/search-service";

afterEach(() => {
  document.body.replaceChildren();
});

const hit = (title: string): SearchHit => ({
  id: title,
  type: "note",
  title,
  tags: [],
  excerpt: "",
});

/** Palet dengan mesin pencari yang baru menjawab saat `answer` dipanggil. */
function openWith(titles: string[]) {
  const state = createStore<SearchState>({ isIndexing: true, version: 0 });
  const waiting: (() => void)[] = [];
  const query = ({ text }: SearchQuery) =>
    new Promise((resolve) => {
      const hits = titles.filter((title) => title.startsWith(text)).map(hit);
      waiting.push(() => {
        resolve({ hits, counts: { note: hits.length, task: 0, project: 0 } });
      });
    });
  const create = vi.fn<(text: string) => void>();
  const openPage = vi.fn<() => void>();
  const openHit = vi.fn<(found: SearchHit) => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const closed = openCommandPalette({
    search: { state, query } as unknown as SearchService,
    commands: [
      { id: "create", label: "Buat tugas", icon: html``, takesText: true, run: create },
      { id: "home", label: "Buka Beranda", icon: html``, run: openPage },
    ],
    openHit,
    openResults: vi.fn(),
    onError,
  });
  const input = document.querySelector<HTMLInputElement>(".palette input");
  if (!input) throw new Error("Isian palet tidak ada");
  return {
    state,
    closed,
    create,
    openPage,
    openHit,
    type: (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    press: (key: string) =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })),
    /** Menjawab pencarian yang paling lama menunggu, atau semuanya. */
    answer: async (count = waiting.length) => {
      for (const resolve of waiting.splice(0, count)) resolve();
      await new Promise((resolve) => setTimeout(resolve));
    },
    active: () =>
      document
        .querySelector('[aria-selected="true"]')
        ?.textContent.replace(/\s+/g, " ")
        .trim(),
  };
}

describe("openCommandPalette", () => {
  it("menjalankan Enter terhadap teks yang diketik walaupun index baru saja selesai", async () => {
    const palette = openWith([]);
    palette.type("Be");
    await palette.answer();
    expect(palette.active()).toBe("Buka Beranda");

    palette.type("Beli semen");
    palette.state.set({ isIndexing: false, version: 1 });
    palette.press("Enter");
    await palette.answer();
    await palette.closed;

    expect(palette.create).toHaveBeenCalledExactlyOnceWith("Beli semen");
    expect(palette.openPage).not.toHaveBeenCalled();
  });

  it("menunggu hasil terbaru bila index selesai setelah Enter ditekan", async () => {
    const palette = openWith([]);
    palette.type("Beli semen");
    palette.press("Enter");
    palette.state.set({ isIndexing: false, version: 1 });
    await palette.answer(1);
    expect(palette.create).not.toHaveBeenCalled();
    await palette.answer();
    await palette.closed;

    expect(palette.create).toHaveBeenCalledExactlyOnceWith("Beli semen");
  });

  it("mempertahankan pilihan saat index bertambah", async () => {
    const palette = openWith(["Rapat dapur", "Rapat warga"]);
    palette.type("Rapat");
    await palette.answer();
    palette.press("ArrowDown");
    await palette.answer();
    expect(palette.active()).toContain("Rapat warga");

    palette.state.set({ version: 1 });
    await palette.answer();
    expect(palette.active()).toContain("Rapat warga");

    palette.press("Enter");
    await palette.closed;
    expect(palette.openHit).toHaveBeenCalledExactlyOnceWith(hit("Rapat warga"));
  });
});
