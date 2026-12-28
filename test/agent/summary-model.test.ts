import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { AssistantMessage, SimpleStreamOptions, Usage } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  type FauxResponseFactory,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { summaryRequests } from "~/agent/summary-requests.ts";
import { fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(30_000);

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

const { faux, models: known } = fauxModels(
  { id: "model", contextWindow: 200_000, maxTokens: 30_000, reasoning: true },
  { id: "other", contextWindow: 16_000, maxTokens: 2000 },
);
const main = faux.getModel("model")!;
const other = { provider: "faux", modelId: "other" };

type Answer = {
  stops?: AssistantMessage["stopReason"];
  content?: AssistantMessage["content"];
  throws?: boolean;
  dollars?: number;
};

const costing = (total: number): Usage => ({
  ...fauxAssistantMessage("").usage,
  cost: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total },
});

function requests(answers: Record<string, Answer>, chosen: Parameters<typeof summaryRequests>[1]["chosen"]) {
  const sent: [string, SimpleStreamOptions | undefined][] = [];
  const warnings: string[] = [];
  const failed: number[] = [];
  const completeSimple: Models["completeSimple"] = async (model, _context, options) => {
    sent.push([model.id, options]);
    const { stops = "stop", content = [fauxText(model.id)], throws, dollars = 1 } = answers[model.id] ?? {};
    if (throws) throw new Error("the network is down");
    return { ...fauxAssistantMessage(content, { stopReason: stops }), usage: costing(dollars) };
  };
  const models = { completeSimple, getModel: known.getModel.bind(known) } as unknown as Models;
  const complete = summaryRequests(models, {
    chosen,
    warn: (message) => warnings.push(message),
    spent: async ({ usage }) => void failed.push(usage.cost.total),
  });
  const summary = { cacheRetention: "none", sessionId: "s", maxTokens: 13_000, reasoning: "high" } as const;
  const ask = (text = "talk", options: SimpleStreamOptions = summary) =>
    complete(main, { messages: [{ role: "user", content: text, timestamp: 0 }] }, options);
  return { ask, sent, warnings, failed, ran: () => sent.map(([id]) => id) };
}

const toOther = async () => ({ model: other, thinking: null });

test("a summary goes to the summary model, with limits and thinking that fit it", async () => {
  const { ask, sent, warnings } = requests({}, toOther);
  await ask();

  expect(sent.map(([id]) => id)).toEqual(["other"]);
  expect(sent[0]![1]!.maxTokens).toBe(2000);
  expect(sent[0]![1]).not.toHaveProperty("reasoning");
  expect(warnings).toEqual([]);
});

test("a request that is not a summary keeps its model", async () => {
  const { ask, ran } = requests({}, toOther);
  await ask("judge this", { maxTokens: 100 });
  expect(ran()).toEqual(["model"]);
});

test.each([
  ["does not fit", toOther, {}, "word ".repeat(20_000), ["model"], "does not fit in faux/other", []],
  [
    "is not connected",
    async () => {
      throw new Error("The model gone/x is not connected.");
    },
    {},
    "talk",
    ["model"],
    "not connected",
    [],
  ],
  [
    "answers with an error",
    toOther,
    { other: { stops: "error", dollars: 2 } },
    "talk",
    ["other", "model"],
    "failed",
    [2, 2],
  ],
  ["cannot be reached", toOther, { other: { throws: true } }, "talk", ["other", "model"], "network is down", []],
  [
    "answers with blank text",
    toOther,
    { other: { content: [fauxText("  ")] } },
    "talk",
    ["other", "model"],
    "no summary",
    [1, 1],
  ],
  [
    "answers with a tool call",
    toOther,
    { other: { content: [fauxText("sure"), fauxToolCall("bash", { command: "ls" })] } },
    "talk",
    ["other", "model"],
    "no summary",
    [1, 1],
  ],
] as const)(
  "a summary model that %s leaves it to the main model, with one warning",
  async (_name, chosen, answers, text, expected, why, booked) => {
    const { ask, ran, warnings, failed } = requests(answers as Record<string, Answer>, chosen);
    const message = await ask(text);
    await ask(text);

    expect(ran()).toEqual([...expected, ...expected]);
    expect(message.usage.cost.total).toBe(1);
    expect(failed).toEqual([...booked]);
    expect(warnings).toEqual([expect.stringContaining(why)]);
  },
);

test("an abort by the user is not tried again on the main model", async () => {
  const { ask, ran, warnings } = requests({ other: { stops: "aborted" } }, toOther);
  expect((await ask()).stopReason).toBe("aborted");
  expect(ran()).toEqual(["other"]);
  expect(warnings).toEqual([]);
});

test("a long conversation is shortened by the summary model", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-summary-"));
  directories.push(directory);
  const { faux: talking, models } = fauxModels(
    { id: "model", contextWindow: 32_768 },
    { id: "other", contextWindow: 32_768 },
  );
  const summaries: string[] = [];
  const respond: FauxResponseFactory = ({ messages }, _options, _state, model) => {
    if (!JSON.stringify(messages[0]).includes("context summarization assistant")) {
      return fauxAssistantMessage(`ok ${"word ".repeat(1200)}`);
    }
    summaries.push(model.id);
    return fauxAssistantMessage("What happened so far.");
  };
  talking.setResponses(Array.from({ length: 80 }, () => respond));
  await writeFile(join(directory, "AGENTS.md"), "");
  await using agent = await openAgent({ ...fauxAgentOptions(directory, models), summaryModel: toOther }, context);

  for (let turn = 1; turn <= 25; turn++) {
    const content = `turn ${turn} ${"text ".repeat(800)}`;
    await (await agent.root.submit({ type: "input", content }, context)).wait(context);
  }

  expect(new Set(summaries)).toEqual(new Set(["other"]));
});

test("a failed summary is counted in the usage of its own model", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-summary-"));
  directories.push(directory);
  const { faux: talking, models } = fauxModels(
    { id: "model", contextWindow: 32_768 },
    { id: "other", contextWindow: 32_768 },
  );
  const respond: FauxResponseFactory = ({ messages }, _options, _state, model) => {
    if (!JSON.stringify(messages[0]).includes("context summarization assistant")) {
      return fauxAssistantMessage(`ok ${"word ".repeat(1200)}`);
    }
    return fauxAssistantMessage(model.id === "other" ? " " : "What happened so far.");
  };
  talking.setResponses(Array.from({ length: 80 }, () => respond));
  await using agent = await openAgent({ ...fauxAgentOptions(directory, models), summaryModel: toOther }, context);

  for (let turn = 1; turn <= 25; turn++) {
    const content = `turn ${turn} ${"text ".repeat(800)}`;
    await (await agent.root.submit({ type: "input", content }, context)).wait(context);
  }

  const { models: used } = await agent.harness.usage(context);
  expect(used["faux/other"]!.input).toBeGreaterThan(0);
});
