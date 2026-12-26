import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { expect, test } from "bun:test";
import { startFigures } from "~/agent/conversation-figures.ts";
import type { Agent } from "~/agent/open-agent.ts";

function usage(input: number, cacheRead: number, total: number) {
  return { input, output: 10, cacheRead, cacheWrite: 0, totalTokens: 0, cost: { total } };
}

function agentSpending(ledgers: object[], entries: object[]) {
  return {
    harness: { usage: async () => ledgers.shift() },
    root: { id: 1, watch: async () => ({ value: { entries }, stop: async () => {} }) },
  } as unknown as Agent;
}

test("the cache share is of this answer, the cost of the whole session, the tokens of the last request", async () => {
  const earlier = { models: { "a/b": usage(100, 0, 2) }, tools: {} };
  const later = { models: { "a/b": usage(150, 150, 5) }, tools: { search: usage(9, 9, 0.5) } };
  const answered = { model: [{ role: "assistant", stopReason: "stop", usage: usage(20, 180, 0) }] };
  const failed = { model: [{ role: "assistant", stopReason: "error", usage: usage(0, 0, 0) }] };

  const figures = await startFigures(agentSpending([earlier, later], [answered, failed]), 200_000, context);

  expect(await figures()).toEqual({ tokens: 210, contextWindow: 200_000, cacheShare: 0.75, cost: 5.5 });
});
