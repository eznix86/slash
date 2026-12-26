import { askExa } from "~/agent/web/exa.ts";
import { timeLimit, type Web } from "~/agent/web/request.ts";
import { asWebData } from "~/agent/web/untrusted.ts";

const USUAL_COUNT = 5;
const MOST_RESULTS = 10;
const LONGEST_SUMMARY = 500;
const LONGEST_UNKNOWN = MOST_RESULTS * LONGEST_SUMMARY;

export type SearchRequest = { query: string; count?: number };

export async function searchWeb({ query, count = USUAL_COUNT }: SearchRequest, web: Web, stop?: AbortSignal) {
  using limit = timeLimit(web.clock, stop);
  const wanted = Math.min(Math.max(Math.trunc(count), 1), MOST_RESULTS);
  const answer = await askExa({ query, count: wanted }, web, limit.signal);
  const results = answer
    .split(/\n+---\n+(?=Title: )/)
    .flatMap((record) => resultIn(record) ?? [])
    .slice(0, wanted)
    .map((result, index) => `${index + 1}. ${result}`);
  const body = results.join("\n\n") || answer.slice(0, LONGEST_UNKNOWN);
  return asWebData("web-results", `Web search for: ${query}`, body);
}

function resultIn(record: string) {
  const field = (name: string) => record.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1]?.trim();
  const address = field("URL");
  if (address === undefined) return undefined;
  const published = field("Published")?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const summary = record
    .split(/^(?:Highlights|Text):/m)
    .slice(1)
    .join("")
    .replace(/\n{2,}/g, "\n")
    .trim();
  const lines = [field("Title") ?? address, address];
  if (published) lines.push(`Published ${published}`);
  lines.push(summary.length > LONGEST_SUMMARY ? `${summary.slice(0, LONGEST_SUMMARY).toWellFormed()}…` : summary);
  return lines.join("\n");
}
