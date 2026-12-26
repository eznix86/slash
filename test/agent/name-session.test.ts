import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { sessionNameFile } from "~/sessions/session-name.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { handOver, isSubagent, offeredTo, resultsIn } from "~test/support/subagents.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function namingAgent(respond: FauxResponseFactory) {
  const directory = await mkdtemp(join(tmpdir(), "pi-name-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "session"));
  const { faux, models } = fauxModels({ id: "model", contextWindow: 1_000_000 });
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  const sessionName = sessionNameFile(join(directory, "session"));
  const agent = await openAgent({ ...fauxAgentOptions(directory, models), sessionName }, context);
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const conversation = conversationWith(agent, 1_000_000);
  async function say(text: string) {
    await conversation.settled(await conversation.submit({ text, delivery: "prompt" }));
    await conversation.waitUntilIdle();
  }
  const modelSees = async () => JSON.stringify((await agent.root.context(context)).messages);
  return { agent, conversation, sessionName, say, modelSees };
}

test("a subagent is not offered the tool", async () => {
  const offered: { main?: string[]; child?: string[] } = {};
  const { say } = await namingAgent((request) => {
    offered[isSubagent(request) ? "child" : "main"] = offeredTo(request);
    if (isSubagent(request) || resultsIn(request).length > 0) return fauxAssistantMessage("Done.");
    return handOver({ task: "look" });
  });
  await say("delegate");
  expect(offered.main).toContain("name_session");
  expect(offered.child).toBeDefined();
  expect(offered.child).not.toContain("name_session");
});

test("after a compaction the next message tells the model the name", async () => {
  const note = 'This session is named \\"long work\\"';
  const { say, conversation, sessionName, modelSees } = await namingAgent((request) =>
    fauxAssistantMessage(
      JSON.stringify(request.messages).includes("context summarization assistant") ? "Summary." : "Fine.",
    ),
  );
  await sessionName.save("long work");
  await say("first");
  for (let turn = 1; turn <= 3; turn++) await say(`turn ${turn} ${"text ".repeat(10_000)}`);
  await conversation.compact({ kind: "asked" });
  expect(await modelSees()).not.toContain(note);
  await say("next");
  expect((await modelSees()).split(note)).toHaveLength(2);
});

test("in a long conversation the model is told the name once", async () => {
  const { say, sessionName, modelSees } = await namingAgent(() => fauxAssistantMessage("Fine."));
  await sessionName.save("long work");
  for (let turn = 1; turn <= 30; turn++) await say(`turn ${turn}`);
  expect((await modelSees()).split("This session is named")).toHaveLength(2);
});
