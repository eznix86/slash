import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type ConversationId, defineExtension, GenerationTask, hook } from "@earendil-works/pi-durable";
import type { QuestionDesk } from "~/agent/questions/desk.ts";
import { unlessAborted } from "~/support/unless-aborted.ts";
import type { Live } from "~/agent/live.ts";

export type CostLimitOptions = Pick<Live, "harness"> & {
  desk: QuestionDesk;
  person: boolean;
  limit: () => Promise<number | undefined>;
  rootId: () => ConversationId;
};

export function costLimit({ desk, person, limit, harness, rootId }: CostLimitOptions) {
  async function stop(conversations: ConversationId[]) {
    for (const id of conversations) {
      await (await harness().conversation(id, BACKGROUND_CONTEXT))?.abort(BACKGROUND_CONTEXT);
    }
  }

  async function hold(task: GenerationTaskId, conversation: ConversationId, context: Context) {
    const most = await limit();
    if (most === undefined) return;
    for (;;) {
      const change = desk.nextChange();
      const spending = await desk.spending(most, context);
      if (spending.kind === "under") return;
      if (spending.kind === "over" && person) {
        const { spent, next } = spending;
        await desk.ask(task, { kind: "cost", spent, limit: most, next }, context);
      } else {
        if (spending.kind === "over") await desk.stopForGood({ spent: spending.spent, limit: most }, context);
        void stop([...new Set([rootId(), conversation])]).catch(() => {});
      }
      context.abortSignal?.throwIfAborted();
      await unlessAborted(change, context.abortSignal);
    }
  }

  return defineExtension({
    name: "cost-limit",
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (_request, api, context) => {
          await hold(api.taskId, api.conversationId, context);
          return undefined;
        },
      }),
    ],
  });
}

type GenerationTaskId = Parameters<QuestionDesk["ask"]>[0];
