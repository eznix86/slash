import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import { AgentDoc, createRegistry, Harness, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";

export async function readSession(session: string, models: Models, context: Context) {
  const storage = await openNodeJsonlStorage(session, context, { readOnly: true });
  const harness = await Harness.open(storage, { models, registry: createRegistry(), readOnly: true }, context);
  try {
    const root = (await harness.conversation(ROOT_CONVERSATION_ID, context))!;
    const view = await root.context(context);
    const agent = await harness.snapshot(AgentDoc, root.id, context);
    return { view, model: agent?.model, spent: await harness.usage(context) };
  } finally {
    await harness.close(context);
  }
}
