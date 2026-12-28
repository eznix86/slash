import { jsonRecords, textOf, textsOf } from "~/agent/web/services/json-records.ts";
import { bearer, type Service } from "~/agent/web/services/service.ts";
import { isRecord } from "~/support/guards.ts";

export const you: Service = {
  id: "you",
  name: "You.com",
  url: "https://api.you.com/mcp/free",
  tool: "you-search",
  keyed: { url: "https://api.you.com/mcp", headers: bearer },
  argumentsFor: ({ query, count }, hasKey) => ({ query, count, ...(hasKey && { intent: query }) }),
  foundIn: (answer) =>
    jsonRecords(
      answer,
      ({ results }) => (isRecord(results) ? (results.web ?? []) : undefined),
      (record) => textsOf(record.snippets) || (textOf(record.description) ?? ""),
      "page_age",
    ),
};
