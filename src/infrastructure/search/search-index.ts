import { Document } from "flexsearch";
import type { ID } from "@/core/types";
import type {
  SearchDocument,
  SearchHit,
  SearchQuery,
  SearchResult,
  SearchType,
} from "@/modules/search/model/search-document";
import { excerptAround, indexTermsOf, wordsOf } from "@/modules/search/model/search-text";

const EXCERPT_LENGTH = 160;

/** Teks yang sudah menjadi kata-kata, dipisahkan spasi. */
interface IndexedFields {
  [field: string]: string;
  id: ID;
  title: string;
  /** Termasuk judul, agar kata di judul dan di isi dapat dicari bersamaan. */
  all: string;
}

/**
 * Index FlexSearch beserta salinan teksnya untuk potongan hasil. Pemecahan kata dilakukan
 * `search-text.ts`: encoder bawaan memecah angka per tiga digit, sehingga "1250" menemukan
 * catatan yang tidak memuatnya.
 */
export class SearchIndex {
  readonly #documents = new Map<ID, SearchDocument>();
  #index = createIndex();

  rebuild(): void {
    this.#documents.clear();
    this.#index = createIndex();
  }

  upsert(document: SearchDocument): void {
    const previous = this.#documents.get(document.id);
    this.#documents.set(document.id, document);
    // Mengganti isi index jauh lebih lambat daripada menambah. Perubahan status, project,
    // atau sematan tidak membutuhkannya.
    if (previous && searchableText(previous) === searchableText(document)) return;
    if (previous) this.#index.remove(document.id);
    this.#index.add({
      id: document.id,
      title: indexTermsOf(document.title).join(" "),
      all: indexTermsOf(searchableText(document)).join(" "),
    });
  }

  remove(id: ID): void {
    if (this.#documents.delete(id)) this.#index.remove(id);
  }

  query({ text, type, limit }: SearchQuery): SearchResult {
    const words = [...new Set(wordsOf(text))];
    const counts: Record<SearchType, number> = { note: 0, task: 0, project: 0 };
    if (words.length === 0) return { hits: [], counts };

    const matches = this.#index.search(words.join(" "), {
      index: ["title", "all"],
      limit: this.#documents.size,
    });
    const idsIn = (field: string) =>
      (matches.find((match) => match.field === field)?.result ?? []) as ID[];
    const inTitle = new Set(idsIn("title"));
    const found = idsIn("all").flatMap((id) => this.#documents.get(id) ?? []);
    for (const document of found) counts[document.type] += 1;

    const phrase = words.join(" ");
    /** Judul mendahului isi, yang aktif mendahului yang selesai, lalu awalan judul. */
    const rank = ({ id, title, inactiveLabel }: SearchDocument): number => {
      const isPhrase = inTitle.has(id) && wordsOf(title).join(" ").startsWith(phrase);
      return (inTitle.has(id) ? 0 : 4) + (inactiveLabel ? 2 : 0) + (isPhrase ? 0 : 1);
    };
    const hits = found
      .filter((document) => !type || document.type === type)
      .map((document) => ({ document, rank: rank(document) }))
      .sort((a, b) => a.rank - b.rank || b.document.updatedAt - a.document.updatedAt)
      .slice(0, limit)
      .map(({ document }) => toHit(document, words));
    return { hits, counts };
  }
}

const createIndex = () =>
  new Document<IndexedFields>({
    document: { id: "id", index: ["title", "all"] },
    tokenize: "forward",
    // Urutan hasil ditentukan `query`, jadi nilai relevansi bawaan hanya memakan memori.
    resolution: 1,
    encode: (text: string) => text.split(" ").filter(Boolean),
  });

const searchableText = ({ title, tags, body }: SearchDocument): string =>
  [title, ...tags, body].join(" ");

const toHit = (
  { id, type, title, tags, body, inactiveLabel }: SearchDocument,
  words: readonly string[],
): SearchHit => ({
  id,
  type,
  title,
  tags,
  excerpt: excerptAround(body, words, EXCERPT_LENGTH),
  ...(inactiveLabel && { inactiveLabel }),
});
