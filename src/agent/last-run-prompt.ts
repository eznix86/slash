import { AssistantEntry, type EntryRecord } from "@earendil-works/pi-durable";
import type { Conversation } from "~/agent/conversation.ts";
import { watchedEntries } from "~/agent/current-entries.ts";
import { isFromTheUser, ranIn } from "~/agent/shell/ran.ts";
import { endsExchange, textOf } from "~/support/message-text.ts";

export async function lastRunPrompt(conversation: Conversation) {
  const entries = await watchedEntries(conversation.watch());
  const answered = entries.findLastIndex((entry) => AssistantEntry.is(entry) && !isCallingTools(entry));
  const earlier = entries.slice(0, Math.max(answered, 0)).findLastIndex(isFinalAnswer);
  const sent = entries.slice(earlier + 1).find(isFromTheUser);
  return sent && !ranIn(sent) ? textOf(sent.model?.[0]) : undefined;
}

function isCallingTools(entry: EntryRecord) {
  const message = entry.model?.[0];
  return message?.role === "assistant" && message.stopReason === "toolUse";
}

const isFinalAnswer = (entry: EntryRecord) => AssistantEntry.is(entry) && endsExchange(entry.model?.[0]);
