import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import { type ConversationView, LiveDoc, UsageDoc } from "@earendil-works/pi-durable";
import type { ActivityStatus } from "~/console/components/activity.ts";
import type { Tokens } from "~/agent/conversation.ts";
import { CurrentMachineDoc } from "~/agent/machines/current.ts";
import { latestRequest, promptTokens, requestTokens } from "~/agent/context-size.ts";
import { readDoc } from "~/agent/view-docs.ts";

export function createStatusReader(before: Tokens, contextWindow?: number) {
  return (view: ConversationView): ActivityStatus => {
    const { generation, tools } = readDoc(view, LiveDoc) ?? {};
    const isRunningTools = tools?.some((slot) => slot.status !== "done");
    const word = generation?.retry
      ? `Retrying (try ${generation.attempt + 1})`
      : isRunningTools
        ? "Working"
        : "Thinking";

    const total = tokensOf(view);
    const live = countTokens((generation?.message as AssistantMessage | undefined)?.usage);
    const input = total.input - before.input + live.input;
    const output = total.output - before.output + live.output;
    const size = liveSize(generation?.message as AssistantMessage | undefined) ?? latestRequest(view.entries)?.tokens;
    const machine = readDoc(view, CurrentMachineDoc)?.machine;
    return {
      word,
      ...(machine ? { on: machine.name } : {}),
      ...(size === undefined ? {} : { context: { tokens: size, contextWindow } }),
      ...(input + output > 0 ? { tokens: { input, output } } : {}),
    };
  };
}

function liveSize(message: AssistantMessage | undefined) {
  return message?.usage && promptTokens(message.usage) > 0 ? requestTokens(message.usage) : undefined;
}

export function tokensOf(view: ConversationView) {
  const { models = {}, tools = {} } = readDoc(view, UsageDoc) ?? {};
  return [...Object.values(models), ...Object.values(tools)].reduce(
    (sum, usage) => {
      const { input, output } = countTokens(usage);
      return { input: sum.input + input, output: sum.output + output };
    },
    { input: 0, output: 0 },
  );
}

function countTokens(usage: Usage | undefined) {
  return {
    input: usage ? promptTokens(usage) : 0,
    output: usage?.output ?? 0,
  };
}
