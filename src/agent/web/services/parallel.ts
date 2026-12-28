import { jsonRecords, textsOf } from "~/agent/web/services/json-records.ts";
import { bearer, type Service } from "~/agent/web/services/service.ts";

const URL = "https://search.parallel.ai/mcp";

export const parallel: Service = {
  id: "parallel",
  name: "Parallel",
  url: URL,
  tool: "web_search",
  keyed: { url: URL, headers: bearer },
  argumentsFor: ({ query }) => ({ objective: query, search_queries: [query] }),
  foundIn: (answer) =>
    jsonRecords(
      answer,
      (parsed) => parsed.results,
      (record) => textsOf(record.excerpts),
      "publish_date",
    ),
};
