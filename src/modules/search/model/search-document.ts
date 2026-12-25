import type { ID } from "@/core/types";

export const SEARCH_TYPES = ["note", "task", "project"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** Bentuk seragam dari semua yang dapat dicari. Diturunkan dari entity, tidak disimpan. */
export interface SearchDocument {
  id: ID;
  type: SearchType;
  title: string;
  /** Teks polos tanpa format. */
  body: string;
  tags: readonly string[];
  updatedAt: number;
  /** Misalnya "Selesai" atau "Diarsipkan". Yang aktif tidak memilikinya. */
  inactiveLabel?: string;
}

export interface SearchQuery {
  text: string;
  /** Tanpa ini, semua jenis ikut. */
  type?: SearchType;
  limit: number;
}

export type SearchHit = Pick<
  SearchDocument,
  "id" | "type" | "title" | "tags" | "inactiveLabel"
> & {
  /** Potongan isi di sekitar kata yang cocok. */
  excerpt: string;
};

export interface SearchResult {
  /** Paling relevan lebih dulu, paling banyak `limit`. */
  hits: SearchHit[];
  /** Jumlah semua yang cocok per jenis, tanpa terpengaruh `type` dan `limit`. */
  counts: Record<SearchType, number>;
}

/** Index di memori. Perintah dijalankan berurutan sesuai pemanggilannya. */
export interface SearchEngine {
  /** Mengosongkan index untuk diisi ulang lewat `upsert`. */
  rebuild(): Promise<void>;
  upsert(documents: readonly SearchDocument[]): Promise<void>;
  remove(id: ID): Promise<void>;
  query(query: SearchQuery): Promise<SearchResult>;
}
