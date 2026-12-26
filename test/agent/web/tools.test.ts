import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { calling, handingOver, offeredTo, play, reportsResults, resultsIn } from "~test/support/subagents.ts";
import { fakeNetwork, html } from "~test/support/web.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function answerTo(respond: FauxResponseFactory) {
  const directory = await mkdtemp(join(tmpdir(), "pi-web-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  faux.setResponses(Array.from({ length: 20 }, () => respond));
  await writeFile(join(directory, "auth.json"), "{}");
  const { network, sent } = fakeNetwork(({ url }) =>
    url.includes("exa")
      ? Response.json({ result: { content: [{ text: "Title: Found\nURL: https://a.example/\nHighlights:\nx" }] } })
      : html("<h1>Read me</h1>"),
  );
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models),
      network,
    },
    context,
  );
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  const conversation = conversationWith(agent);
  return { answer: (await conversation.lastExchange())?.answer ?? "", sent };
}

const bothCalls = () => calling(["web_search", { query: "bun" }], ["web_read", { url: "https://a.example/" }]);
const usingTheWeb = (request: Parameters<FauxResponseFactory>[0]) =>
  resultsIn(request).length === 0 ? bothCalls() : reportsResults(request);

test("the conversation searches and reads the web through the network that it was given", async () => {
  const { answer, sent } = await answerTo(usingTheWeb);

  expect(answer).toContain("1. Found\nhttps://a.example/");
  expect(answer).toContain("# Read me");
  expect(sent).toHaveLength(2);
});

test.each(["explore", "worker"] as const)("a %s subagent has both web tools and they work", async (kind) => {
  let offered: string[] = [];
  const { answer } = await answerTo(
    play({
      parent: handingOver({ kind, task: "look" }),
      child: (request) => {
        offered = offeredTo(request);
        return usingTheWeb(request);
      },
    }),
  );

  expect(offered).toContain("web_search");
  expect(offered).toContain("web_read");
  expect(answer).toContain("# Read me");
});

test("a refused address is a tool error that the agent hears", async () => {
  const { answer, sent } = await answerTo((request) =>
    resultsIn(request).length === 0
      ? calling(["web_read", { url: "http://127.0.0.1/" }])
      : fauxAssistantMessage(resultsIn(request).map((result) => `${result.isError} ${result.text}`)[0]!),
  );

  expect(answer).toContain("true");
  expect(answer).toContain("127.0.0.1 is not a public address");
  expect(sent).toHaveLength(0);
});
