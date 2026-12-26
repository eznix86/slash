import { USER_AGENT } from "~/agent/web/network.ts";
import { bodyOf, unreachable, type Web } from "~/agent/web/request.ts";
import { asWebData } from "~/agent/web/untrusted.ts";
import type { Clock } from "~/support/clock.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

const HOST = "mcp.exa.ai";
const ENDPOINT = `https://${HOST}/mcp?tools=web_search_exa`;
const RETRIES = 2;
const LONGEST_WAIT_S = 5;
const LONGEST_REASON = 500;

type Question = { query: string; count: number };

type Reply = { result?: { content?: { text?: string }[]; isError?: boolean }; error?: { message?: string } };

export async function askExa({ query, count }: Question, { network, clock }: Web, signal: AbortSignal) {
  const init = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "web_search_exa", arguments: { query, numResults: count } },
    }),
    redirect: "error" as const,
    signal,
  };
  for (let retries = 0; ; retries++) {
    const response = await unlessAborted(network.fetch(ENDPOINT, init), signal).catch(unreachable(HOST, signal));
    if (response.ok) return textIn((await bodyOf(response, HOST, signal)).toString());
    await response.body?.cancel();
    if (response.status !== 429) throw new Error(`The search service answered ${response.status}`);
    if (retries === RETRIES) throw new Error("The search service is busy (429), try again later");
    await pause(clock, retryAfter(response, clock), signal);
  }
}

function retryAfter(response: Response, clock: Clock) {
  const value = response.headers.get("retry-after") ?? "";
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - clock.now()) / 1000;
  return Math.min(Math.max(Number.isNaN(seconds) ? 1 : seconds, 0), LONGEST_WAIT_S) * 1000;
}

async function pause(clock: Clock, milliseconds: number, signal: AbortSignal) {
  const rung = Promise.withResolvers<void>();
  using _timer = clock.after(milliseconds, rung.resolve);
  await unlessAborted(rung.promise, signal);
}

function textIn(body: string) {
  const reply = replyIn(body);
  const text = reply?.result?.content?.map((part) => part.text ?? "").join("\n");
  if (reply?.error) throw refusal(reply.error.message);
  if (reply?.result?.isError) throw refusal(text);
  if (text === undefined) throw new Error("The search service gave an answer that cannot be read");
  return text;
}

function refusal(reason: string | undefined) {
  const said = (reason || "no reason given").slice(0, LONGEST_REASON).toWellFormed();
  return new Error(asWebData("web-results", "The search service refused", said));
}

function replyIn(body: string): Reply | undefined {
  const events = body.split(/\r?\n\r?\n/).map((event) =>
    event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length))
      .join("\n"),
  );
  for (const candidate of [body, ...events]) {
    const reply = parsedJson(candidate) as Reply | null | undefined;
    if (reply?.result || reply?.error) return reply;
  }
  return undefined;
}
