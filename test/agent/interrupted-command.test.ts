import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { calling, resultsIn } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

test("an interrupted command is not told before the next prompt, so that whoever watches sees it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "slash-interrupted-"));
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory = (request) =>
    resultsIn(request).length > 0
      ? fauxAssistantMessage("Started.")
      : calling(["bash", { command: "sleep 30", background: true }]);
  faux.setResponses(Array.from({ length: 10 }, () => respond));
  const open = async () => {
    const agent = await openAgent(fauxAgentOptions(directory, models), context);
    const conversation = conversationWith(agent);
    return Object.assign(conversation, { agent });
  };
  const told = async ({ agent }: Awaited<ReturnType<typeof open>>) => {
    const view = await agent.root.watch(context);
    await view.stop();
    return JSON.stringify(view.value.entries).includes("interrupted after");
  };
  try {
    const first = await open();
    await first.submit({ text: "go", delivery: "prompt" });
    await first.waitUntilIdle();
    await first[Symbol.asyncDispose]();

    await using again = await open();
    for (let at = 0; at < 100; at++) await again.agent.harness.commit(async () => {}, context);
    expect(await told(again)).toBe(false);
    await again.submit({ text: "and now", delivery: "prompt" });
    expect(await told(again)).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
