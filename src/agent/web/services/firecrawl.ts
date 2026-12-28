import { jsonRecords, textOf } from "~/agent/web/services/json-records.ts";
import { bearer, type Service } from "~/agent/web/services/service.ts";
import { isRecord } from "~/support/guards.ts";

const URL = "https://mcp.firecrawl.dev/v2/mcp";

export const firecrawl: Service = {
  id: "firecrawl",
  name: "Firecrawl",
  url: URL,
  tool: "firecrawl_search",
  keyed: { url: URL, headers: bearer },
  argumentsFor: ({ query, count }) => ({ query, objective: query, limit: count }),
  foundIn: (answer) =>
    jsonRecords(
      answer,
      ({ data }) => (isRecord(data) ? (data.web ?? []) : undefined),
      (record) => textOf(record.description) ?? "",
    ),
};
