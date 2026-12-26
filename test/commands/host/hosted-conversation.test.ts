import { expect, test } from "bun:test";
import type { Conversation } from "~/agent/conversation.ts";
import { hostedConversation } from "~/commands/host/hosted-conversation.ts";

function agent(broken: Partial<Conversation>) {
  return {
    async watch() {
      return { stop: async () => {} };
    },
    async markFigures() {},
    async submit() {
      return 1;
    },
    async waitUntilIdle() {},
    async runFailure() {
      return undefined;
    },
    ...broken,
  } as unknown as Conversation;
}

const fail = async () => {
  throw new Error("broken");
};

async function submitted(broken: Partial<Conversation>) {
  const idle = Promise.withResolvers<void>();
  const runs = hostedConversation(agent(broken), { measures: "turns", thinking: { levels: [] }, onIdle: idle.resolve });
  const sent = runs.conversation.submit({ text: "go", delivery: "prompt" });
  await sent.catch(() => {});
  await idle.promise;
  return { runs, sent };
}

test.each(["watch", "markFigures"] as const)("a run whose %s fails at the start is not left running", async (name) => {
  const { runs, sent } = await submitted({ [name]: fail });
  await expect(sent).rejects.toThrow("broken");
  expect(runs.isRunning()).toBe(false);
});

test("a run whose outcome cannot be read ends as failed", async () => {
  const { runs } = await submitted({ runFailure: fail });
  expect(runs.outcome()).toEqual({ kind: "failed", reason: "broken" });
  expect(runs.isRunning()).toBe(false);
});

test("the level that was set last is the one that the run offers to a screen", async () => {
  const thinking = { levels: ["low", "high"] as const, inEffect: "low" as const };
  const runs = hostedConversation(agent({ setThinking: async () => {} }), {
    measures: "turns",
    thinking,
    onIdle() {},
  });
  await runs.conversation.setThinking("high");
  expect(runs.thinking()).toEqual({ levels: ["low", "high"], chosen: "high", inEffect: "high" });
});
