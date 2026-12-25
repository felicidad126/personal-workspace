import type { SearchResult } from "@/modules/search/model/search-document";
import { SearchIndex } from "./search-index";
import type { SearchCommand, SearchReply, SearchRequest } from "./search-protocol";

const index = new SearchIndex();

function run(command: SearchCommand): SearchResult | undefined {
  switch (command.type) {
    case "rebuild":
      index.rebuild();
      return undefined;
    case "upsert":
      for (const document of command.documents) index.upsert(document);
      return undefined;
    case "remove":
      index.remove(command.id);
      return undefined;
    case "query":
      return index.query(command.query);
  }
}

addEventListener("message", ({ data }: MessageEvent<SearchRequest>) => {
  const { requestId, command } = data;
  let reply: SearchReply;
  try {
    reply = { requestId, result: run(command) };
  } catch (error) {
    reply = { requestId, error: String(error) };
  }
  postMessage(reply);
});
