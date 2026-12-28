import { USER_AGENT } from "~/agent/web/network.ts";
import { bodyOf, timeLimit, type Web } from "~/agent/web/request.ts";
import type { Found, Question, Service } from "~/agent/web/services/service.ts";
import { parsedJson } from "~/support/parsed-json.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";

const ATTEMPT_MS = 8000;
const LONGEST_QUOTE = 100;
const LONGEST_PAUSE_MS = 24 * 60 * 60 * 1000;
const RESET_HEADERS = ["ratelimit-reset", "x-ratelimit-reset", "x-ratelimit-reset-requests"];

const BAD_KEY =
  /\b40[13]\b|unauthori[sz]ed|(invalid|revoked)[^.\n]{0,30}api.?key|api.?key[^.\n]{0,30}(invalid|revoked)/i;
const AT_LIMIT = /rate.?limit|too many requests|quota|limit (was )?(reached|exceeded)|\b429\b|\b402\b|credits/i;

export type Cause = "limit" | "down" | "key" | "other";

export type Reply =
  | { kind: "answered"; found: Found[] | string }
  | { kind: "failed"; cause: Cause; reason: string; quoted?: string; retryMs?: number };

type Failed = Extract<Reply, { kind: "failed" }>;

type McpReply = { result?: { content?: { text?: string }[]; isError?: boolean }; error?: { message?: string } };

type Asked = { service: Service; question: Question; key: string | undefined };

export async function askService(asked: Asked, { network, clock }: Web, stop?: AbortSignal): Promise<Reply> {
  const { service, key } = asked;
  const url = key === undefined ? service.url : service.keyed.url;
  using limit = timeLimit(clock, stop, ATTEMPT_MS);
  const { signal } = limit;
  let response: Response | undefined;
  try {
    signal.throwIfAborted();
    response = await unlessAborted(network.fetch(url, { ...requestFor(asked), signal }), signal);
    const hasKey = key !== undefined;
    if (!response.ok) {
      await response.body?.cancel();
      return refusedBy(response, hasKey, clock.now());
    }
    const text = (await bodyOf(response, new URL(url).host, signal)).toString();
    const body = key === undefined ? text : text.replaceAll(key, "[key]");
    return replyIn(service, body, { hasKey, headers: response.headers, now: clock.now() });
  } catch {
    stop?.throwIfAborted();
    if (signal.aborted) return { kind: "failed", cause: "down", reason: "no answer in 8 s" };
    const reason = response ? "gave an answer that cannot be read" : "could not be reached";
    return { kind: "failed", cause: "down", reason };
  }
}

function requestFor({ service, question, key }: Asked) {
  const params = { name: service.tool, arguments: service.argumentsFor(question, key !== undefined) };
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": USER_AGENT,
      ...(key !== undefined && service.keyed.headers(key)),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    redirect: "error" as const,
  };
}

function refusedBy({ status, headers }: Response, hasKey: boolean, now: number): Failed {
  const reason = `answered ${status}`;
  if (hasKey && (status === 401 || status === 403)) return { kind: "failed", cause: "key", reason };
  if (status === 429 || status === 402) {
    return { kind: "failed", cause: "limit", reason, retryMs: retryAfter(headers, now, "limit") };
  }
  const isDown = status >= 500 || status === 401 || status === 403;
  return { kind: "failed", cause: isDown ? "down" : "other", reason, retryMs: retryAfter(headers, now, "down") };
}

type Seen = { hasKey: boolean; headers: Headers; now: number };

function replyIn(service: Service, body: string, seen: Seen): Reply {
  const reply = envelopeIn(body);
  const text = reply?.result?.content?.map((part) => part.text ?? "").join("\n");
  if (reply?.error) return refusal(reply.error.message, seen);
  if (reply?.result?.isError) return refusal(text, seen);
  const found = text === undefined ? undefined : service.foundIn(text);
  if (found === undefined) return { kind: "failed", cause: "down", reason: "gave an answer that cannot be read" };
  return { kind: "answered", found };
}

function refusal(said = "", { hasKey, headers, now }: Seen): Failed {
  const quoted = said.replace(/\s+/g, " ").trim().slice(0, LONGEST_QUOTE).toWellFormed() || undefined;
  const cause = hasKey && BAD_KEY.test(said) ? "key" : AT_LIMIT.test(said) ? "limit" : "other";
  const retryMs = cause === "limit" ? retryAfter(headers, now, cause) : undefined;
  return { kind: "failed", cause, reason: "refused", quoted, retryMs };
}

function retryAfter(headers: Headers, now: number, cause: "limit" | "down") {
  const after = headers.get("retry-after");
  let wait = after === null ? Number.NaN : /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - now;
  const reset = RESET_HEADERS.map((name) => headers.get(name)).find((value) => value !== null);
  if (Number.isNaN(wait) && cause === "limit" && reset && /^\d+(\.\d+)?$/.test(reset)) wait = untilReset(+reset, now);
  return wait > 0 ? Math.min(wait, LONGEST_PAUSE_MS) : undefined;
}

function untilReset(value: number, now: number) {
  if (value > 1e12) return value - now;
  return value > 1e9 ? value * 1000 - now : value * 1000;
}

function envelopeIn(body: string): McpReply | undefined {
  const events = body.split(/\r?\n\r?\n/).map((event) =>
    event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length))
      .join("\n"),
  );
  for (const candidate of [body, ...events]) {
    const reply = parsedJson(candidate) as McpReply | null | undefined;
    if (reply?.result || reply?.error) return reply;
  }
  return undefined;
}
