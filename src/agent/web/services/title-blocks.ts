import type { Found } from "~/agent/web/services/service.ts";

export function titleBlocks(answer: string): Found[] | string {
  const found = answer.split(/\n+---\n+(?=Title: )/).flatMap((block) => foundIn(block) ?? []);
  return found.length > 0 ? found : answer;
}

function foundIn(block: string): Found | undefined {
  const field = (name: string) => block.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1]?.trim();
  const address = field("URL");
  if (address === undefined) return undefined;
  const text = block
    .split(/^(?:Highlights|Text|Snippets):/m)
    .slice(1)
    .join("");
  return { title: field("Title"), address, date: field("Published"), text };
}
