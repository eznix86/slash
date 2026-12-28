import type { Service } from "~/agent/web/services/service.ts";
import { titleBlocks } from "~/agent/web/services/title-blocks.ts";

const URL = "https://mcp.exa.ai/mcp?tools=web_search_exa";

export const exa: Service = {
  id: "exa",
  name: "Exa",
  url: URL,
  tool: "web_search_exa",
  keyed: { url: URL, headers: (key) => ({ "x-api-key": key }) },
  argumentsFor: ({ query, count }) => ({ query, objective: query, numResults: count }),
  foundIn: titleBlocks,
};
