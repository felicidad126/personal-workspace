import type { ID } from "@/core/types";
import type {
  SearchDocument,
  SearchQuery,
  SearchResult,
} from "@/modules/search/model/search-document";

export type SearchCommand =
  | { type: "rebuild" }
  | { type: "upsert"; documents: readonly SearchDocument[] }
  | { type: "remove"; id: ID }
  | { type: "query"; query: SearchQuery };

/** `requestId` mencocokkan jawaban dengan permintaannya. */
export interface SearchRequest {
  requestId: number;
  command: SearchCommand;
}

export type SearchReply = { requestId: number } & (
  { result: SearchResult | undefined } | { error: string }
);
