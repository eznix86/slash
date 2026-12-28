import type { AssistantMessage, Message, ToolCall } from "@earendil-works/pi-ai";
import { estimateMessageTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import { CompactionEntry, type ContextView, type EntryRecord, ResetEntry } from "@earendil-works/pi-durable";
import { latestRequest } from "~/agent/context-size.ts";
import { isFromTheUser } from "~/agent/shell/ran.ts";
import { textOf } from "~/support/message-text.ts";

export const PART_NAMES = {
  results: "tool results",
  yours: "your messages",
  answers: "answers",
  thinking: "thinking",
  calls: "tool calls",
  tools: "tool definitions",
  instructions: "instructions",
  notes: "notes",
  summaries: "summaries",
} as const;

export type PartKind = keyof typeof PART_NAMES;

export type Item =
  | { kind: "call"; name: string; args: Record<string, unknown>; tokens: number }
  | { kind: "yours" | "answer" | "note" | "summary"; text: string; tokens: number };

type Sized = { part: PartKind; tokens: number };

const LARGEST = 5;

export type ContextParts = ReturnType<typeof contextParts>;

export function contextParts(view: Pick<ContextView, "head" | "entries" | "contributions">, system: Message[]) {
  const sized: Sized[] = [
    { part: "instructions", tokens: estimateTextTokens(getCurrentSystemPrompt(system)) },
    { part: "tools", tokens: toolTokens(system) },
  ];
  const items: Item[] = [];
  const calls = new Map<string, ToolCall>();
  view.entries.forEach((entry, index) => {
    for (const message of view.contributions[index] ?? []) {
      switch (message.role) {
        case "system":
          break;
        case "assistant":
          addAnswer(message, { sized, items, calls });
          break;
        case "toolResult": {
          const tokens = estimateMessageTokens(message);
          const call = calls.get(message.toolCallId);
          sized.push({ part: "results", tokens });
          items.push({ kind: "call", name: message.toolName, args: call?.arguments ?? {}, tokens });
          break;
        }
        case "user": {
          const tokens = estimateMessageTokens(message);
          const { part, kind } = sourceOf(entry);
          sized.push({ part, tokens });
          items.push({ kind, text: textOf(message), tokens });
          break;
        }
        default:
          message satisfies never;
      }
    }
  });
  return scaled(sized, items, measuredTokens(view));
}

function sourceOf(entry: EntryRecord) {
  if (CompactionEntry.is(entry) || ResetEntry.is(entry)) return { part: "summaries", kind: "summary" } as const;
  if (isFromTheUser(entry)) return { part: "yours", kind: "yours" } as const;
  return { part: "notes", kind: "note" } as const;
}

type Found = { sized: Sized[]; items: Item[]; calls: Map<string, ToolCall> };

function addAnswer(message: AssistantMessage, { sized, items, calls }: Found) {
  for (const block of message.content) {
    const tokens = estimateMessageTokens({ ...message, content: [block] });
    switch (block.type) {
      case "text":
        sized.push({ part: "answers", tokens });
        items.push({ kind: "answer", text: block.text, tokens });
        break;
      case "thinking":
        sized.push({ part: "thinking", tokens });
        break;
      case "toolCall":
        sized.push({ part: "calls", tokens });
        calls.set(block.id, block);
        break;
      default:
        block satisfies never;
    }
  }
}

function toolTokens(system: Message[]) {
  const tools = getCurrentTools(system);
  return tools.length > 0 ? estimateTextTokens(JSON.stringify(tools)) : 0;
}

function measuredTokens({ head, entries }: Pick<ContextView, "head" | "entries">) {
  const id = head?.id;
  return latestRequest(entries.filter((entry) => id === undefined || entry.id > id))?.tokens;
}

function scaled(sized: Sized[], items: Item[], measured: number | undefined) {
  const estimate = sized.reduce((total, { tokens }) => total + tokens, 0);
  const factor = measured === undefined || estimate === 0 ? 1 : measured / estimate;
  const sums = new Map<PartKind, number>();
  for (const { part, tokens } of sized) sums.set(part, (sums.get(part) ?? 0) + tokens);
  const total = measured ?? estimate;
  const parts = [...sums]
    .map(([part, tokens]) => ({ part, tokens: Math.round(tokens * factor) }))
    .filter(({ tokens }) => tokens > 0)
    .sort((one, other) => other.tokens - one.tokens);
  const largest = items
    .map((item) => ({ ...item, tokens: Math.round(item.tokens * factor) }))
    .filter(({ tokens }) => tokens > 0)
    .sort((one, other) => other.tokens - one.tokens)
    .slice(0, LARGEST);
  return { total, isMeasured: measured !== undefined, parts, largest };
}
