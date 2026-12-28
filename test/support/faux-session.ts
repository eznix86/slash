import { join } from "node:path";
import { ROOT_CONVERSATION_ID } from "~/support/session-log.ts";

export async function fauxSession(directory: string, id: string, said: string, at = 1) {
  const value = {
    timestamp: at,
    kind: "pi.user",
    id: 2,
    conversationId: ROOT_CONVERSATION_ID,
    model: [{ content: said }],
  };
  await Bun.write(join(directory, id, "main.jsonl"), `${JSON.stringify({ writes: [{ value }] })}\n`);
}
