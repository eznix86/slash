import type { Context } from "@earendil-works/chord/context";
import type { Usage } from "@earendil-works/pi-ai";
import { latestRequest, promptTokens } from "~/agent/context-size.ts";
import type { Agent } from "~/agent/open-agent.ts";
import type { ConversationFigures } from "~/console/measurements.ts";

export async function startFigures(agent: Agent, contextWindow: number | undefined, context: Context) {
  const before = await spentSoFar(agent, context);

  return async (): Promise<ConversationFigures> => {
    const after = await spentSoFar(agent, context);
    const read = after.read - before.read;
    const prompt = after.prompt - before.prompt;
    return {
      tokens: await tokensNow(agent, context),
      contextWindow,
      cacheShare: prompt > 0 ? read / prompt : undefined,
      cost: after.cost,
    };
  };
}

async function spentSoFar(agent: Agent, context: Context) {
  const { models, tools } = await agent.harness.usage(context);
  const requests: Usage[] = Object.values(models);
  const sum = (usages: Usage[], count: (usage: Usage) => number) =>
    usages.reduce((total, usage) => total + count(usage), 0);
  return {
    read: sum(requests, (usage) => usage.cacheRead),
    prompt: sum(requests, promptTokens),
    cost: sum([...requests, ...Object.values(tools)], (usage) => usage.cost.total),
  };
}

async function tokensNow(agent: Agent, context: Context) {
  const watch = await agent.root.watch(context);
  const { entries } = watch.value;
  await watch.stop();
  return latestRequest(entries)?.tokens;
}
