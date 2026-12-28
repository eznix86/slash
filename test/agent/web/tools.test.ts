import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { calling, handingOver, offeredTo, play, reportsResults, resultsIn } from "~test/support/subagents.ts";
import { fakeNetwork, headerOf, html } from "~test/support/web.ts";
import { answerOf } from "~test/support/search.ts";
import { memoryPauses } from "~/agent/web/pauses.ts";
import { SERVICE_IDS } from "~/agent/web/services/table.ts";
import { patientForCard } from "~test/support/card-clock.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Given = { key?: string; warn?: (message: string) => void; answer?: (key: string | undefined) => Response };

async function answerTo(respond: FauxResponseFactory, { key, warn = () => {}, answer }: Given = {}) {
  const directory = await mkdtemp(join(tmpdir(), "pi-web-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  faux.setResponses(Array.from({ length: 20 }, () => respond));
  await writeFile(join(directory, "auth.json"), "{}");
  const { network, sent } = fakeNetwork(({ url }) =>
    url.includes("exa")
      ? (answer?.(key) ?? answerOf(`Title: Found\nURL: https://a.example/\nHighlights:\n${key}`))
      : url.includes("parallel")
        ? answerOf('{"results":[]}')
        : html("<h1>Read me</h1>"),
  );
  const search = {
    off: async () => SERVICE_IDS.filter((id) => id !== "exa" && !(answer && id === "parallel")),
    keyOf: async () => key,
    pauses: memoryPauses(patientForCard()),
  };
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models),
      network,
      search,
      warn,
    },
    context,
  );
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const submission = await agent.root.submit({ type: "input", content: "go" }, context);
  await submission.wait(context);
  const conversation = conversationWith(agent);
  const written = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: directory, absolute: true }), (file) =>
    Bun.file(file).text(),
  );
  return { answer: (await conversation.lastExchange())?.answer ?? "", sent, written: written.join("\n") };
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

test("the key is sent to its service and is written nowhere in the session", async () => {
  const { answer, sent, written } = await answerTo(usingTheWeb, { key: "private-key-value" });

  const searched = sent.find(({ url }) => url.includes("exa"));
  expect(headerOf(searched!, "x-api-key")).toBe("private-key-value");
  expect(answer).toContain("[key]");
  expect(written).toContain("web_search");
  expect(written).not.toContain("private-key-value");
});

test("a refused key is told once, although another service answered", async () => {
  const warned: string[] = [];
  const searchTwice: FauxResponseFactory = (request) =>
    resultsIn(request).length < 2 ? calling(["web_search", { query: "bun" }]) : reportsResults(request);
  await answerTo(searchTwice, {
    key: "wrong",
    warn: (message) => warned.push(message),
    answer: () => new Response("", { status: 401 }),
  });

  expect(warned).toEqual([
    "Exa refused your key, so another service answered. Replace it in / settings, under Web search.",
  ]);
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
