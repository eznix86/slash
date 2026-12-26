import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { DEFAULT_COMPACTION_POLICY } from "@earendil-works/pi-durable";
import { compactionFor } from "~/agent/compaction.ts";
import { openAgent } from "~/agent/open-agent.ts";
import { fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(30_000);

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function agentWith(contextWindow: number, instructions = "", compactAt?: number) {
  const directory = await mkdtemp(join(tmpdir(), "pi-compaction-"));
  directories.push(directory);
  const { faux, models } = fauxModels({ id: "model", contextWindow });
  await writeFile(join(directory, "AGENTS.md"), instructions);
  const warnings: string[] = [];
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models),
      warn: (message) => warnings.push(message),
      compaction: { at: async () => compactAt, idleAbove: async () => "off" },
    },
    context,
  );
  return { agent, faux, warnings };
}

test.each([16_384, 32_768])("a long conversation on a model with %i tokens compacts and goes on", async (window) => {
  const { agent, faux, warnings } = await agentWith(window);
  const sizes: number[] = [];
  let summaries = 0;
  const respond: FauxResponseFactory = ({ messages }) => {
    if (JSON.stringify(messages[0]).includes("summar")) {
      summaries += 1;
      return fauxAssistantMessage("What happened so far.");
    }
    sizes.push(Math.ceil(JSON.stringify(messages).length / 4));
    return fauxAssistantMessage(`answer ${sizes.length} ${"word ".repeat(1200)}`);
  };
  faux.setResponses(Array.from({ length: 80 }, () => respond));
  await using _agent = agent;

  for (let turn = 1; turn <= 25; turn++) {
    const submission = await agent.root.submit(
      { type: "input", content: `turn ${turn} ${"text ".repeat(800)}` },
      context,
    );
    expect(await submission.wait(context)).toMatchObject({ status: "done" });
  }

  expect(sizes).toHaveLength(25);
  expect(Math.max(...sizes)).toBeLessThan(window);
  expect(summaries).toBeGreaterThan(0);
  expect(warnings).toEqual([]);
});

test.each([200_000, 1_000_000])("a model with %i tokens keeps the library's compaction", (window) => {
  const { reserveTokens, keepRecentTokens, backgroundTokens } = DEFAULT_COMPACTION_POLICY;
  expect(compactionFor(window)).toEqual({ reserveTokens, keepRecentTokens, backgroundTokens });
});

test.each([
  [32_768, 0, 0],
  [32_768, 90_000, 1],
  [1_000_000, 90_000, 0],
])("a window of %i with %i characters of instructions warns %i times", async (window, characters, warned) => {
  const { agent, warnings } = await agentWith(window, "rule ".repeat(characters / 5));
  await using _agent = agent;
  expect(warnings).toHaveLength(warned);
});

test("an amount to compact at that the instructions already fill is not used, and it warns once", async () => {
  const { agent, faux, warnings } = await agentWith(1_000_000, "rule ".repeat(8000), 20_000);
  let summaries = 0;
  const respond: FauxResponseFactory = ({ messages }) => {
    if (JSON.stringify(messages[0]).includes("summar")) summaries += 1;
    return fauxAssistantMessage(`ok ${"word ".repeat(400)}`);
  };
  faux.setResponses(Array.from({ length: 30 }, () => respond));
  await using _agent = agent;

  for (let turn = 1; turn <= 6; turn++) {
    await agent.readCompactAt();
    const submission = await agent.root.submit(
      { type: "input", content: `turn ${turn} ${"text ".repeat(3000)}` },
      context,
    );
    expect(await submission.wait(context)).toMatchObject({ status: "done" });
    await agent.root.waitForIdle(context);
  }

  expect(summaries).toBe(0);
  expect(warnings).toEqual([expect.stringContaining("compact-at of 20000 tokens is not used")]);
});

test("a window of 8192 tokens leaves a summary enough room, and the conversation goes on", async () => {
  const { agent, faux } = await agentWith(8192);
  const limits: number[] = [];
  const respond: FauxResponseFactory = ({ messages }, options) => {
    if (!JSON.stringify(messages[0]).includes("summar")) return fauxAssistantMessage(`ok ${"word ".repeat(400)}`);
    limits.push(options?.maxTokens ?? 0);
    return fauxAssistantMessage("What happened so far.");
  };
  faux.setResponses(Array.from({ length: 60 }, () => respond));
  await using _agent = agent;

  for (let turn = 1; turn <= 15; turn++) {
    const submission = await agent.root.submit(
      { type: "input", content: `turn ${turn} ${"text ".repeat(300)}` },
      context,
    );
    expect(await submission.wait(context)).toMatchObject({ status: "done" });
  }

  expect(limits.length).toBeGreaterThan(0);
  expect(Math.min(...limits)).toBeGreaterThanOrEqual(3000);
});

test("a window too small to summarize proposes a new session once, and never asks for a summary", async () => {
  const { agent, faux, warnings } = await agentWith(4096);
  let summaries = 0;
  const respond: FauxResponseFactory = ({ messages }) => {
    if (JSON.stringify(messages[0]).includes("summar")) summaries += 1;
    return fauxAssistantMessage(`ok ${"word ".repeat(400)}`);
  };
  faux.setResponses(Array.from({ length: 20 }, () => respond));
  await using _agent = agent;

  for (let turn = 1; turn <= 6; turn++) {
    const submission = await agent.root.submit(
      { type: "input", content: `turn ${turn} ${"text ".repeat(300)}` },
      context,
    );
    expect(await submission.wait(context)).toMatchObject({ status: "done" });
  }

  expect(summaries).toBe(0);
  expect(warnings).toEqual([expect.stringContaining("/ new")]);
});
