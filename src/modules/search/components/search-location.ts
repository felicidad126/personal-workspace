import { SEARCH_TYPES, type SearchType } from "../model/search-document";

export interface SearchLocation {
  text: string;
  type: SearchType | undefined;
}

/** Alamat halaman hasil. Kata kunci ikut di URL agar bertahan saat refresh dan kembali. */
export function searchHref({ text, type }: SearchLocation): string {
  const params = new URLSearchParams();
  if (text) params.set("q", text);
  if (type) params.set("type", type);
  const query = params.toString();
  return query ? `#/search?${query}` : "#/search";
}

export function readSearchLocation(hash: string): SearchLocation {
  const params = new URLSearchParams(hash.split("?").slice(1).join("?"));
  return {
    text: params.get("q") ?? "",
    type: SEARCH_TYPES.find((type) => type === params.get("type")),
  };
}
