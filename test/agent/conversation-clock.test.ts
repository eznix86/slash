import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { tokensOf } from "~/agent/activity-status.ts";
import { openAgent } from "~/agent/open-agent.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

async function conversationIn(directory: string) {
  const { faux, models } = fauxModels({ id: "model" });
  const agent = await openAgent(fauxAgentOptions(directory, models), context);
  return { conversation: conversationWith(agent), faux };
}

test("a screen that opens during a run gets the start time and the token base of that run", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-clock-"));
  const { conversation, faux } = await conversationIn(directory);
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("bash", { command: "true" }), { stopReason: "toolUse" }),
    async () => {
      asked.resolve();
      await answer.promise;
      return fauxAssistantMessage("Done.");
    },
  ]);
  try {
    await using _conversation = conversation;
    const first = await conversation.watch();
    const id = await conversation.submit({ text: "go", delivery: "prompt" });
    await asked.promise;
    await Bun.sleep(20);
    const later = await conversation.watch();

    expect(later.clock).toEqual(first.clock);
    expect(tokensOf(later.value).input).toBeGreaterThan(later.clock.tokensBefore.input);

    answer.resolve();
    expect(await conversation.settled(id)).toEqual({ kind: "answered" });
    await conversation.waitUntilIdle();
    const next = await conversation.watch();
    expect(next.clock.startedAt).toBeGreaterThan(first.clock.startedAt);
    expect(next.clock.tokensBefore).toEqual(tokensOf(next.value));
    await Promise.all([first.stop(), later.stop(), next.stop()]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
