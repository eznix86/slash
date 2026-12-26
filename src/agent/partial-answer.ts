import { LiveDoc } from "@earendil-works/pi-durable";
import type { Conversation } from "~/agent/conversation.ts";
import { readDoc } from "~/agent/view-docs.ts";
import { textOf } from "~/support/message-text.ts";

export async function partialAnswer(conversation: Conversation) {
  const watch = await conversation.watch();
  const content = readDoc(watch.value, LiveDoc)?.generation?.message?.content;
  await watch.stop();
  return textOf({ content }) || undefined;
}
