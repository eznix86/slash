import { AssistantEntry, type EntryRecord } from "@earendil-works/pi-durable";
import { isFromTheUser } from "~/agent/shell/ran.ts";
import { endsExchange } from "~/support/message-text.ts";

export function exchangeStart(entries: readonly EntryRecord[]) {
  let from = entries.findLastIndex((entry) => isFromTheUser(entry));
  if (from < 0) return 0;
  for (let at = from - 1; at >= 0 && !isFinalAnswer(entries[at]!); at--) if (isFromTheUser(entries[at]!)) from = at;
  return from;
}

function isFinalAnswer(entry: EntryRecord) {
  return AssistantEntry.is(entry) && endsExchange(entry.model?.[0]);
}
