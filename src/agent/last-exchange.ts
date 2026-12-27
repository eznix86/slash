import type { Context } from "@earendil-works/chord/context";
import { AssistantEntry, type EntryRecord } from "@earendil-works/pi-durable";
import { watchedEntries } from "~/agent/current-entries.ts";
import type { Agent } from "~/agent/open-agent.ts";
import { isFromTheUser, ranIn } from "~/agent/shell/ran.ts";
import { textOf } from "~/support/message-text.ts";
import { asTyped } from "~/support/user-command.ts";

export async function lastExchange(agent: Agent, context: Context) {
  const entries = await watchedEntries(agent.root.watch(context));
  const sentAt = entries.findLastIndex((entry) => isFromTheUser(entry));
  if (sentAt < 0) return undefined;
  const answers = entries.slice(sentAt + 1).filter((entry) => AssistantEntry.is(entry));
  const said = (entry: EntryRecord) => textOf(entry.model?.[0]);
  const sentAs = (entry: EntryRecord) => {
    const ran = ranIn(entry);
    return ran ? asTyped(ran.command) : said(entry);
  };
  return { sent: sentAs(entries[sentAt]!), answer: answers.map(said).findLast(Boolean) };
}
