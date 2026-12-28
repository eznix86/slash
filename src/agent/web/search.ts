import { askService, type Reply } from "~/agent/web/ask-service.ts";
import { isResting, type Pause, pauseWords } from "~/agent/web/pauses.ts";
import type { Web } from "~/agent/web/request.ts";
import type { SearchSetup } from "~/agent/web/search-setup.ts";
import type { Found, Question, Service } from "~/agent/web/services/service.ts";
import { SERVICES } from "~/agent/web/services/table.ts";
import type { Turns } from "~/agent/web/turns.ts";
import { asWebData } from "~/agent/web/untrusted.ts";
import { spelled } from "~/config/name.ts";

const USUAL_COUNT = 5;
const MOST_RESULTS = 10;
const LONGEST_TITLE = 200;
const LONGEST_ADDRESS = 2000;
const LONGEST_SUMMARY = 500;
const LONGEST_UNKNOWN = MOST_RESULTS * LONGEST_SUMMARY;

export type SearchRequest = { query: string; count?: number };

export type Searching = { setup: SearchSetup; turns: Turns };

export type Route = { title: string; tried: string[]; refused?: string[] };

type Watching = { stop?: AbortSignal; asks?: (route: Route) => Promise<void> };

type Failed = Extract<Reply, { kind: "failed" }>;

export async function searchWeb(
  { query, count = USUAL_COUNT }: SearchRequest,
  web: Web,
  { setup, turns }: Searching,
  { stop, asks }: Watching = {},
) {
  const question = { query, count: Math.min(Math.max(Math.trunc(count), 1), MOST_RESULTS) };
  const off = await setup.off();
  const on = SERVICES.filter(({ id }) => !off.includes(id));
  if (on.length === 0) throw new Error(`No search service is on. Run ${spelled("settings")} to turn one on.`);
  const paused = await setup.pauses.all();
  const keys = new Map(await Promise.all(on.map(async ({ id }) => [id, await setup.keyOf(id)] as const)));
  const now = web.clock.now();
  const resting = new Set(on.filter(({ id }) => paused[id] && isResting(paused[id], now, keys.get(id))).map(idOf));
  const worthTrying = candidates(on, resting, paused);
  const refused = on.filter(({ id }) => resting.has(id) && paused[id]!.why === "key").map(({ name }) => name);
  const failures = new Map<string, Failed>();
  const tried: string[] = [];
  let title = "";
  for (const [index, service] of turns.order(worthTrying).entries()) {
    stop?.throwIfAborted();
    if (index > 0) turns.asked(service.id);
    title = service.name;
    const route = { title, tried: [...tried] };
    await asks?.(route);
    const reply = await attempt(service, question, {
      web,
      setup,
      stop,
      key: keys.get(service.id),
      wasPaused: service.id in paused,
    });
    if (reply.kind === "answered") {
      return { route: { ...route, refused }, text: shown(question, reply.found) };
    }
    failures.set(service.id, reply);
    if (reply.cause === "key") refused.push(service.name);
    tried.push(`${service.name}: ${whyLeft(reply)}`);
  }
  if (tried.length > 0) await asks?.({ title, tried });
  throw allFailed(on, failures, resting, paused, web.clock.now());
}

const idOf = ({ id }: Service) => id;

function candidates(on: Service[], resting: Set<string>, paused: Record<string, Pause>) {
  const free = on.filter(({ id }) => !resting.has(id));
  if (free.length > 0) return free;
  const endsAt = ({ id }: Service) => {
    const pause = paused[id]!;
    return pause.why === "key" ? Infinity : pause.until;
  };
  const soonest = on.toSorted((one, other) => endsAt(one) - endsAt(other))[0]!;
  return endsAt(soonest) === Infinity ? [] : [soonest];
}

type Attempt = {
  web: Web;
  setup: SearchSetup;
  stop: AbortSignal | undefined;
  key: string | undefined;
  wasPaused: boolean;
};

async function attempt(service: Service, question: Question, { web, setup, stop, key, wasPaused }: Attempt) {
  const startedAt = web.clock.now();
  const reply = await askService({ service, question, key }, web, stop);
  if (reply.kind === "answered") {
    if (wasPaused) await setup.pauses.lift(service.id).catch(() => {});
  } else if (reply.cause !== "other") {
    const failure =
      reply.cause === "key" ? { why: reply.cause, key: key! } : { why: reply.cause, startedAt, retryMs: reply.retryMs };
    await setup.pauses.failed(service.id, failure).catch(() => {});
  }
  return reply;
}

const LEFT_FOR = { limit: "limit reached", key: "key refused" };

const whyLeft = ({ cause, reason }: Failed) => (cause === "limit" || cause === "key" ? LEFT_FOR[cause] : reason);

function allFailed(
  on: Service[],
  failures: Map<string, Failed>,
  resting: Set<string>,
  paused: Record<string, Pause>,
  now: number,
) {
  const lines = on.map(({ id, name }) => {
    const failed = failures.get(id);
    const pause = resting.has(id) ? paused[id] : undefined;
    if (failed?.cause === "key" || (!failed && pause?.why === "key")) return `${name} refused the key`;
    if (failed) return `${name}: ${failed.reason}${failed.quoted ? `, "${failed.quoted}"` : ""}`;
    return pause ? `${name}: ${pauseWords(pause, now)}` : `${name}: not tried`;
  });
  const heading = lines.length === 1 && lines[0]!.endsWith("refused the key") ? `: ${lines[0]}` : "";
  return new Error(asWebData("web-results", `Web search failed${heading}`, lines.join("\n")));
}

function shown({ query, count }: Question, found: Found[] | string) {
  const body =
    typeof found === "string"
      ? found.slice(0, LONGEST_UNKNOWN).toWellFormed()
      : found
          .filter(({ address }) => address.length <= LONGEST_ADDRESS)
          .slice(0, count)
          .map((one, index) => `${index + 1}. ${linesOf(one)}`)
          .join("\n\n") || "No results";
  return asWebData("web-results", `Web search for: ${query}`, body);
}

function linesOf({ title, address, date, text }: Found) {
  const published = date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const summary = text.replace(/\n{2,}/g, "\n").trim();
  const lines = [cut(title?.trim() || address, LONGEST_TITLE), address];
  if (published) lines.push(`Published ${published}`);
  lines.push(cut(summary, LONGEST_SUMMARY));
  return lines.join("\n");
}

const cut = (text: string, longest: number) =>
  text.length > longest ? `${text.slice(0, longest).toWellFormed()}…` : text;
