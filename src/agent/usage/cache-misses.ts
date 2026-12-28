import type { AssistantMessage, SystemMessage } from "@earendil-works/pi-ai";
import { CompactionEntry, type EntryRecord, ResetEntry, SystemEntry } from "@earendil-works/pi-durable";
import { promptTokens } from "~/agent/context-size.ts";

export type Cause =
  | { kind: "model"; from: string; to: string }
  | { kind: "instructions" }
  | { kind: "tools" }
  | { kind: "compacted" }
  | { kind: "pause"; milliseconds: number };

export type Miss = { lost: number; cost?: number; causes: Cause[] };

export type CacheMisses = { kind: "unreported" } | { kind: "listed"; shown: Miss[]; more: number };

export type Retention = "short" | "long";

export type CacheLife = (model: { provider: string; modelId: string }, retention: Retention) => number | undefined;

const FULL_HIT = 0.95;
const LEAST_LOST = 1024;
const SHOWN = 5;
const UNKNOWN_LIFE_MS = 60 * 60_000;

type Head = { sections: Map<string, string>; tools: Map<string, string> };

type Request = { message: AssistantMessage; head: Head; isCompacted: boolean; retention: Retention };

export function cacheMisses(entries: readonly EntryRecord[], cacheLife: CacheLife): CacheMisses {
  const misses: Miss[] = [];
  let head = emptyHead();
  let isRebased = false;
  let isCompacted = false;
  let previous: Request | undefined;
  let isReported = false;
  let retention: Retention = "long";

  for (const entry of entries) {
    if (ResetEntry.is(entry)) previous = undefined;
    if (CompactionEntry.is(entry)) isCompacted = true;
    if (entry.head !== undefined) isRebased = true;
    const message = entry.model?.[0];
    if (SystemEntry.is(entry) && message?.role === "system") {
      head = patched(isRebased ? emptyHead() : head, message);
      isRebased = false;
    }
    if (message?.role !== "assistant" || !isRequest(message)) continue;
    retention = writtenFor(message) ?? retention;
    const request = { message, head, isCompacted, retention };
    isReported ||= message.usage.cacheRead + message.usage.cacheWrite > 0;
    const miss = previous && missBetween(previous, request, cacheLife);
    if (miss) misses.push(miss);
    previous = request;
    isCompacted = false;
  }

  if (!isReported) return { kind: "unreported" };
  misses.sort((one, other) => (other.cost ?? 0) - (one.cost ?? 0) || other.lost - one.lost);
  return { kind: "listed", shown: misses.slice(0, SHOWN), more: Math.max(0, misses.length - SHOWN) };
}

function isRequest({ stopReason, usage }: AssistantMessage) {
  return stopReason !== "error" && stopReason !== "aborted" && promptTokens(usage) > 0;
}

function writtenFor({ usage }: AssistantMessage): Retention | undefined {
  if (usage.cacheWrite === 0 || usage.cacheWrite1h === undefined) return undefined;
  return usage.cacheWrite1h > 0 ? "long" : "short";
}

function missBetween(previous: Request, request: Request, cacheLife: CacheLife): Miss | undefined {
  const { usage } = request.message;
  const reusable = Math.min(promptTokens(previous.message.usage), promptTokens(usage));
  const reused = Math.min(usage.cacheRead, reusable);
  const lost = reusable - reused;
  if (reused / reusable >= FULL_HIT || lost < LEAST_LOST) return undefined;
  const uncached = usage.input + usage.cacheWrite;
  const price = uncached > 0 ? (usage.cost.input + usage.cost.cacheWrite) / uncached : 0;
  const cost = price > 0 ? lost * price : undefined;
  return { lost, cost, causes: causesBetween(previous, request, cacheLife) };
}

function causesBetween(previous: Request, request: Request, cacheLife: CacheLife) {
  const causes: Cause[] = [];
  const { provider, model: modelId } = previous.message;
  const now = request.message;
  if (provider !== now.provider || modelId !== now.model) causes.push({ kind: "model", from: modelId, to: now.model });
  if (!isSame(previous.head.sections, request.head.sections)) causes.push({ kind: "instructions" });
  if (!isSame(previous.head.tools, request.head.tools)) causes.push({ kind: "tools" });
  if (request.isCompacted) causes.push({ kind: "compacted" });
  const life = cacheLife({ provider, modelId }, previous.retention) ?? UNKNOWN_LIFE_MS;
  const milliseconds = now.timestamp - previous.message.timestamp;
  if (milliseconds > life) causes.push({ kind: "pause", milliseconds });
  return causes;
}

const emptyHead = (): Head => ({ sections: new Map(), tools: new Map() });

function patched(head: Head, { content, sections, toolsAdded, toolsRemoved }: SystemMessage): Head {
  const next = { sections: new Map(head.sections), tools: new Map(head.tools) };
  if (content.length > 0) next.sections.set("", JSON.stringify(content));
  for (const [name, text] of Object.entries(sections ?? {})) {
    if (text === null) next.sections.delete(name);
    else next.sections.set(name, text);
  }
  for (const { name } of toolsRemoved ?? []) next.tools.delete(name);
  for (const tool of toolsAdded ?? []) next.tools.set(tool.name, JSON.stringify(tool));
  return next;
}

function isSame(one: Map<string, string>, other: Map<string, string>) {
  return one.size === other.size && [...one].every(([name, value]) => other.get(name) === value);
}
