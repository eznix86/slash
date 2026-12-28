import { memoryPauses } from "~/agent/web/pauses.ts";
import { type SearchRequest, searchWeb } from "~/agent/web/search.ts";
import type { SearchSetup } from "~/agent/web/search-setup.ts";
import { SERVICE_IDS, SERVICES } from "~/agent/web/services/table.ts";
import { createTurns } from "~/agent/web/turns.ts";
import type { Clock } from "~/support/clock.ts";
import { fakeNetwork, type Sent } from "~test/support/web.ts";

export const answerOf = (text: string, isError = false) =>
  Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }], ...(isError && { isError }) } });

export async function recorded(id: string) {
  for (const kind of ["sse", "json"]) {
    const file = Bun.file(new URL(`search-answers/${id}.${kind}`, import.meta.url));
    if (await file.exists()) return new Response(await file.text());
  }
  throw new Error(`No recorded answer of ${id}`);
}

export const serviceAt = ({ url }: Sent) =>
  SERVICES.find((service) => [service.url, service.keyed.url].includes(url))!.id;

export function steppedClock() {
  let time = 0;
  const clock: Clock = { now: () => time, zone: () => undefined, after: () => ({ [Symbol.dispose]() {} }) };
  return { clock, pass: (milliseconds: number) => (time += milliseconds) };
}

type Answer = (sent: Sent) => Response | Promise<Response>;

type Rig = {
  on?: string[];
  keys?: Record<string, string>;
  answers?: Record<string, Answer>;
  clock?: Clock;
  setup?: Partial<SearchSetup>;
};

export function searchRig({ on = ["exa", "parallel", "keenable"], keys = {}, answers = {}, ...given }: Rig = {}) {
  const clock = given.clock ?? steppedClock().clock;
  const network = fakeNetwork((sent) => (answers[serviceAt(sent)] ?? (() => recorded(serviceAt(sent))))(sent));
  const setup: SearchSetup = {
    off: async () => SERVICE_IDS.filter((id) => !on.includes(id)),
    keyOf: async (id) => keys[id],
    pauses: memoryPauses(clock),
    ...given.setup,
  };
  const searching = { setup, turns: createTurns(() => 0) };
  return {
    ...network,
    setup,
    asked: () => network.sent.map(serviceAt),
    search: (request: SearchRequest = { query: "bun" }, stop?: AbortSignal) =>
      searchWeb(request, { network: network.network, clock }, searching, { stop }),
  };
}
