import type { Context } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";

export async function currentEntries(conversation: Conversation, context: Context) {
  return (await conversation.context(context)).entries;
}
