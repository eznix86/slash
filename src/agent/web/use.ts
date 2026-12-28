import { type ConversationId, type EntryRecord, ToolResultEntry, type Tx, UserEntry } from "@earendil-works/pi-durable";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { WEB_READ_TOOL, WEB_SEARCH_TOOL } from "~/console/components/tool-words.ts";

const PAGE_OF_ENTRIES = 100;

export async function usedTheWeb(tx: Tx, conversationId: ConversationId) {
  let cursor;
  do {
    const page = await tx.scanEntries({ conversationId }, PAGE_OF_ENTRIES, cursor);
    for (const entry of page.items) {
      if (UserEntry.is(entry)) return false;
      if (ToolResultEntry.is(entry) && isFromTheWeb(entry)) return true;
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return false;
}

function isFromTheWeb(entry: EntryRecord) {
  const result = entry.model?.[0];
  if (result?.role !== "toolResult") return false;
  if (result.toolName === AGENT_TOOL) return (result.details as { usedWeb?: boolean } | undefined)?.usedWeb === true;
  return result.toolName === WEB_SEARCH_TOOL || (!result.isError && result.toolName === WEB_READ_TOOL);
}
