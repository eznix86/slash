import type { Service } from "~/agent/web/services/service.ts";
import { titleBlocks } from "~/agent/web/services/title-blocks.ts";

const URL = "https://api.keenable.ai/mcp";

export const keenable: Service = {
  id: "keenable",
  name: "Keenable",
  url: URL,
  tool: "search_web_pages",
  keyed: { url: URL, headers: (key) => ({ "x-api-key": key }) },
  argumentsFor: ({ query, count }) => ({ query, max_results: count }),
  foundIn(answer) {
    const found = titleBlocks(answer);
    return typeof found === "string" && /^No results found/m.test(answer) ? [] : found;
  },
};
