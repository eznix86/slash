import type { Context } from "@earendil-works/chord/context";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import { currentEntries } from "~/agent/current-entries.ts";
import type { SessionName } from "~/agent/name-tool.ts";
import { detailsOf } from "~/agent/transcript/entries.ts";
import { isFromTheUser } from "~/agent/shell/ran.ts";
import { userWrite } from "~/agent/user-write.ts";
import { NAME_SESSION_TOOL } from "~/console/components/tool-words.ts";

const KIND = "app.session-name";
const REMINDER_KIND = "app.session-unnamed";
const MOST_REMINDERS = 5;
const ENTRIES_AT_ONCE = 200;

const REMINDER =
  `This session still has no name. Call ${NAME_SESSION_TOOL} before your answer, with your next step if there is ` +
  "one, never in the same message as your final answer. This note is from the program, not from the user: do not " +
  "mention it.";

const note = (name: string) =>
  `This session is named "${name}". Keep this name unless the user asks for another. This note is from the ` +
  "program, not from the user: do not mention it.";

export async function noteSessionName(conversation: Conversation, sessionName: SessionName, context: Context) {
  const name = sessionName.load();
  if (name === undefined) return remindToName(conversation, context);
  const entries = await currentEntries(conversation, context);
  if (entries.map(nameIn).findLast((known) => known !== undefined) === name) return;
  await conversation.submit(userWrite({ kind: KIND, data: { title: name } }, note(name)), context);
}

async function remindToName(conversation: Conversation, context: Context) {
  let reminders = 0;
  let hasSpoken = false;
  let cursor: Parameters<Conversation["entries"]>[2];
  do {
    const page = await conversation.entries({}, ENTRIES_AT_ONCE, cursor, context);
    reminders += page.items.filter((entry) => entry.kind === REMINDER_KIND).length;
    hasSpoken ||= page.items.some(isFromTheUser);
    cursor = page.next;
  } while (cursor !== undefined);
  if (!hasSpoken || reminders >= MOST_REMINDERS) return;
  await conversation.submit(userWrite({ kind: REMINDER_KIND }, REMINDER), context);
}

function nameIn(entry: EntryRecord) {
  if (entry.kind === KIND) return detailsOf(entry.data).title;
  const message = entry.model?.[0];
  if (message?.role !== "toolResult" || message.toolName !== NAME_SESSION_TOOL || message.isError) return undefined;
  return detailsOf(message.details).title;
}
