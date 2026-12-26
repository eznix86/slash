import type { Context } from "@earendil-works/chord/context";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import { currentEntries } from "~/agent/current-entries.ts";
import type { SessionName } from "~/agent/name-tool.ts";
import { detailsOf } from "~/agent/transcript/entries.ts";
import { NAME_SESSION_TOOL } from "~/console/components/tool-words.ts";

const KIND = "app.session-name";

const note = (name: string) =>
  `This session is named "${name}". Keep this name unless the user asks for another. This note is from the ` +
  "program, not from the user: do not mention it.";

export async function noteSessionName(conversation: Conversation, sessionName: SessionName, context: Context) {
  const name = sessionName.load();
  if (name === undefined) return;
  const entries = await currentEntries(conversation, context);
  if (entries.map(nameIn).findLast((known) => known !== undefined) === name) return;
  const entry = {
    kind: KIND,
    data: { title: name },
    model: [{ role: "user" as const, content: note(name), timestamp: Date.now() }],
  };
  await conversation.submit({ type: "write", entry }, context);
}

function nameIn(entry: EntryRecord) {
  if (entry.kind === KIND) return detailsOf(entry.data).title;
  const message = entry.model?.[0];
  if (message?.role !== "toolResult" || message.toolName !== NAME_SESSION_TOOL || message.isError) return undefined;
  return detailsOf(message.details).title;
}
