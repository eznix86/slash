import type { Context } from "@earendil-works/chord/context";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";

export async function currentEntries(conversation: Conversation, context: Context) {
  return (await conversation.context(context)).entries;
}

type Watched = { value: { entries: readonly EntryRecord[] }; stop(): Promise<unknown> };

export async function watchedEntries(opening: Promise<Watched>) {
  const watch = await opening;
  const { entries } = watch.value;
  await watch.stop();
  return entries;
}
