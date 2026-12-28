import { USER_AGENT } from "~/agent/web/network.ts";
import type { Services } from "~/inspect/types.ts";
import { isRecord } from "~/support/guards.ts";

export const PUBLIC_REPORTS = "https://api.osv.dev";

const MOST_AT_ONCE = 1000;
const ANSWER_WITHIN_MS = 20_000;

export type Package = { name: string; version: string };

const MALICIOUS = /^MAL-[\w-]+$/;

function maliciousIn(result: unknown) {
  const found = isRecord(result) && Array.isArray(result.vulns) ? result.vulns : [];
  return found
    .map((one) => (isRecord(one) && typeof one.id === "string" ? one.id : ""))
    .find((id) => MALICIOUS.test(id));
}

async function ask(packages: Package[], { reports, signal }: Services) {
  const queries = packages.map(({ name, version }) => ({ package: { ecosystem: "npm", name }, version }));
  const response = await fetch(`${reports}/v1/querybatch`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ queries }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_WITHIN_MS)]),
  });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  const answer: unknown = await response.json();
  if (!isRecord(answer) || !Array.isArray(answer.results)) throw new Error("the answer is broken");
  return answer.results.map(maliciousIn);
}

export async function reportsOf(packages: Package[], services: Services) {
  const reported = new Map<Package, string>();
  if (services.limits.deniedBy(new URL(services.reports).hostname) !== undefined) return { reported, isMissing: true };
  try {
    for (let at = 0; at < packages.length; at += MOST_AT_ONCE) {
      const batch = packages.slice(at, at + MOST_AT_ONCE);
      const found = await ask(batch, services);
      found.forEach((id, index) => id && reported.set(batch[index]!, id));
    }
    return { reported, isMissing: false };
  } catch {
    services.signal.throwIfAborted();
    return { reported, isMissing: true };
  }
}
