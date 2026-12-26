import type { AssistantMessage, Message, Usage } from "@earendil-works/pi-ai";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import {
  CompactionEntry,
  type Conversation,
  type EntryId,
  type EntryRecord,
  ResetEntry,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";

export type CompactionSize = { before?: number; after?: number; cost?: number; isIdle?: boolean };

export function promptTokens({ input, cacheRead, cacheWrite }: Usage) {
  return input + cacheRead + cacheWrite;
}

export function requestTokens(usage: Usage) {
  return promptTokens(usage) + usage.output;
}

export function latestRequest(entries: readonly EntryRecord[]) {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!;
    if (CompactionEntry.is(entry) || ResetEntry.is(entry)) return undefined;
    const message = entry.model?.[0];
    if (message?.role !== "assistant" || !isAnswer(message)) continue;
    const { provider, model: modelId, timestamp: at, usage } = message;
    return { entry: entry.id, at, tokens: requestTokens(usage), model: { provider, modelId } };
  }
  return undefined;
}

function isAnswer({ stopReason, usage }: AssistantMessage) {
  return stopReason !== "error" && stopReason !== "aborted" && requestTokens(usage) > 0;
}

type SizeChange = { from: EntryId; to: EntryId };

export async function compactionSize(root: Conversation, { from, to }: SizeChange, context: Context) {
  const earlier = await root.context(context, { at: from });
  const head = earlier.head?.id;
  const measured = latestRequest(earlier.entries.filter((entry) => head === undefined || entry.id > head));
  if (!measured) return {};
  const later = await root.context(context, { at: to });
  const after = measured.tokens - estimated(earlier.messages) + estimated(later.messages);
  return { before: measured.tokens, after: Math.max(estimated(later.messages), after) } satisfies CompactionSize;
}

export function recordedSize(entries: readonly EntryRecord[], summary: EntryId): CompactionSize {
  const at = entries.findIndex((entry) => entry.id === summary);
  const head = entries[at]?.head;
  const earlier = entries.slice(0, at);
  const previous = earlier.findLast((entry) => entry.head !== undefined);
  const measured = latestRequest(earlier.filter((entry) => previous === undefined || entry.id > previous.id));
  if (!measured || head === undefined) return {};
  const messagesOf = (some: readonly EntryRecord[]) => some.flatMap((entry) => entry.model ?? []);
  const kept = earlier.filter((entry) => entry.head === undefined && entry.id >= head);
  const dropped = earlier.filter(
    (entry) => entry === previous || (entry.id >= (previous?.head ?? 0) && entry.id < head),
  );
  const added = estimated(messagesOf([entries[at]!]));
  const after = measured.tokens - estimated(messagesOf(dropped)) + added;
  return { before: measured.tokens, after: Math.max(added + estimated(messagesOf(kept)), after) };
}

function estimated(messages: readonly Message[]) {
  return messages.reduce(
    (total, message) => total + (message.role === "system" ? 0 : estimateMessageTokens(message)),
    0,
  );
}
