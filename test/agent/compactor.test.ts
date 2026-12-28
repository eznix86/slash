import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import { type FauxResponseFactory, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import { manualClock } from "~test/support/manual-clock.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(30_000);

const MINUTE = 60_000;
const CACHE = { short: 300, long: 3600 };

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

type Setup = {
  idleAbove?: number | "off";
  compactAt?: () => number | undefined;
  contextWindow?: number;
  cacheLife?: typeof CACHE | "unknown";
  price?: number;
  longCache?: boolean;
};

type Asked = { kind: "answer" | "summary"; retention: string | undefined; session: string | undefined; text: string };

async function setUp(setup: Setup = {}) {
  const { idleAbove = 20_000, compactAt, contextWindow = 1_000_000, cacheLife = CACHE, price = 0 } = setup;
  const { longCache } = setup;
  const directory = await mkdtemp(join(tmpdir(), "pi-compactor-"));
  directories.push(directory);
  const { faux, models } = fauxModels({ id: "model", contextWindow }, { id: "other", contextWindow });
  if (cacheLife !== "unknown") for (const model of faux.models) model.promptCache = cacheLife;
  const priced: Models = new Proxy(models, {
    get(target, name) {
      if (name === "completeSimple") {
        return async (...args: Parameters<Models["completeSimple"]>) => {
          const message = await target.completeSimple(...args);
          message.usage.cost.total = price;
          return message;
        };
      }
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const asked: Asked[] = [];
  let summaryGate = Promise.resolve();
  let next: FauxResponseFactory | undefined;
  const respond: FauxResponseFactory = async (request, options, state, model) => {
    const text = JSON.stringify(request.messages);
    const kind = text.includes("context summarization assistant") ? "summary" : "answer";
    asked.push({ kind, retention: options?.cacheRetention, session: options?.sessionId, text });
    if (kind === "summary") {
      await Promise.race([
        summaryGate,
        new Promise<void>((resolve) => options?.signal?.addEventListener("abort", () => resolve())),
      ]);
      return fauxAssistantMessage("What happened so far.");
    }
    const step = next;
    next = undefined;
    return step ? step(request, options, state, model) : fauxAssistantMessage("Fine.");
  };
  faux.setResponses(Array.from({ length: 60 }, () => respond));

  const clock = manualClock();
  await writeFile(join(directory, "AGENTS.md"), "");
  const openWith = async (modelId: string) => {
    const agent = await openAgent(
      {
        ...fauxAgentOptions(directory, priced),
        clock,
        model: { provider: "faux", modelId },
        longCache,
        guard: { person: true, asksBeforeRisky: async () => false, costLimit: async () => undefined },
        compaction: { at: async () => compactAt?.(), idleAbove: async () => idleAbove },
      },
      context,
    );
    return { agent, conversation: conversationWith(agent, contextWindow) };
  };
  let opened = await openWith("model");
  const { agent, conversation } = opened;

  async function say(text: string) {
    await conversation.settled(await conversation.submit({ text, delivery: "prompt" }));
    await conversation.waitUntilIdle();
  }

  return {
    agent,
    conversation,
    clock,
    asked,
    say,
    async long(turns = 3) {
      for (let turn = 1; turn <= turns; turn++) await say(`turn ${turn} ${"text ".repeat(10_000)}`);
    },
    answersNext: (step: FauxResponseFactory) => void (next = step),
    holdSummaries() {
      const gate = Promise.withResolvers<void>();
      summaryGate = gate.promise;
      return gate.resolve;
    },
    async summaryAsked() {
      while (!asked.some(({ kind }) => kind === "summary")) await Bun.sleep(5);
    },
    summaries: () => asked.filter(({ kind }) => kind === "summary"),
    async switchModel(modelId: string) {
      await opened.conversation[Symbol.asyncDispose]();
      opened = await openWith(modelId);
      return opened.conversation;
    },
    async modelSees() {
      return JSON.stringify((await agent.root.context(context)).messages);
    },
    [Symbol.asyncDispose]: () => opened.conversation[Symbol.asyncDispose](),
  };
}

const idle = { kind: "idle" } as const;

test("an idle conversation is due five minutes before its cache of one hour ends", async () => {
  await using run = await setUp();
  await run.long();
  const wait = (await run.conversation.idleDue())! - run.clock.now();
  expect(wait).toBeGreaterThan(54 * MINUTE);
  expect(wait).toBeLessThanOrEqual(55 * MINUTE);
  expect(await run.conversation.compact(idle)).toEqual({ kind: "notDue" });
  expect(run.summaries()).toHaveLength(0);
});

test("when due it compacts once, shows both sizes and the price, and the price counts", async () => {
  await using run = await setUp({ price: 0.31 });
  await run.long();
  await run.conversation.markFigures();
  run.clock.pass(56 * MINUTE);

  const outcome = await run.conversation.compact(idle);

  expect(outcome).toMatchObject({ kind: "compacted", reason: "idle", cost: 0.31 });
  const { before, after } = outcome as { before: number; after: number };
  expect(before).toBeGreaterThan(37_000);
  expect(after).toBeLessThan(before - 10_000);
  expect((await run.conversation.figures()).cost).toBeCloseTo(0.31);
  expect(await run.modelSees()).toContain("What happened so far.");
  expect(await run.conversation.idleDue()).toBeUndefined();
  expect(await run.conversation.compact(idle)).toEqual({ kind: "notDue" });
  expect(run.summaries()).toHaveLength(1);
});

test("the price of an idle compaction does not count toward the cost limit of an answer", async () => {
  await using run = await setUp({ price: 5 });
  await run.long();
  run.clock.pass(56 * MINUTE);
  const release = run.holdSummaries();
  const compacting = run.conversation.compact(idle);
  await run.summaryAsked();
  await run.say("go on");
  release();
  await compacting;

  expect(await run.agent.desk.spending(1, context)).toEqual({ kind: "under" });
});

test.each([
  ["the cache has ended already", {}, 61 * MINUTE],
  ["the context is small", { idleAbove: 900_000 }, 56 * MINUTE],
  ["it is turned off", { idleAbove: "off" }, 56 * MINUTE],
  ["the cache life of the model is unknown", { cacheLife: "unknown" }, 56 * MINUTE],
] as const)("nothing is compacted when %s", async (_why, setup, later) => {
  await using run = await setUp(setup);
  await run.long();
  run.clock.pass(later);
  expect(await run.conversation.idleDue()).toBeUndefined();
  expect(await run.conversation.compact(idle)).toEqual({ kind: "notDue" });
  expect(run.summaries()).toHaveLength(0);
});

test("nothing is compacted while a question waits for an answer", async () => {
  await using run = await setUp();
  await run.long();
  run.clock.pass(56 * MINUTE);
  run.answersNext(() =>
    fauxAssistantMessage(
      fauxToolCall("ask_user", {
        question: "Which?",
        choices: ["One", "Two"].map((label) => ({ label, explanation: label })),
      }),
      { stopReason: "toolUse" },
    ),
  );
  await run.conversation.submit({ text: "ask me", delivery: "prompt" });
  while ((await run.conversation.questions()).length === 0) await Bun.sleep(5);
  expect(await run.conversation.compact(idle)).toEqual({ kind: "notDue" });
  await run.conversation.abort();
});

test("a message during an idle summary is answered at once, and the summary is placed afterwards", async () => {
  await using run = await setUp();
  await run.long();
  run.clock.pass(56 * MINUTE);
  const release = run.holdSummaries();
  const compacting = run.conversation.compact(idle);
  await run.summaryAsked();

  await run.say("still there?");

  expect(run.asked.at(-1)).toMatchObject({ kind: "answer" });
  expect(await run.modelSees()).toContain("turn 1 ");
  release();
  expect(await compacting).toMatchObject({ kind: "compacted" });
  expect(await run.modelSees()).toContain("What happened so far.");
  expect(await run.modelSees()).toContain("still there?");
});

test("stopping a compaction leaves the conversation as it was", async () => {
  await using run = await setUp();
  await run.long();
  const before = await run.modelSees();
  run.holdSummaries();
  const compacting = run.conversation.compact({ kind: "asked" });
  await run.summaryAsked();
  await run.conversation.stopCompaction();
  expect(await compacting).toEqual({ kind: "stopped" });
  expect(await run.modelSees()).toBe(before);
});

test("an asked compaction takes the words as instructions, and a short conversation has nothing to compact", async () => {
  await using run = await setUp();
  expect(await run.conversation.compact({ kind: "asked" })).toEqual({ kind: "nothing" });
  await run.say("hello");
  expect(await run.conversation.compact({ kind: "asked" })).toEqual({ kind: "nothing" });
  await run.long();
  expect(await run.conversation.compact({ kind: "asked", instructions: "keep the test names" })).toMatchObject({
    kind: "compacted",
    reason: "asked",
  });
  expect(run.summaries()[0]!.text).toContain("Additional focus: keep the test names");
});

test("the conversation of the user asks for the long cache, subagents and summaries do not", async () => {
  await using run = await setUp();
  await run.long();
  run.answersNext(() =>
    fauxAssistantMessage(fauxToolCall("agent", { kind: "explore", title: "look", task: "look around" }), {
      stopReason: "toolUse",
    }),
  );
  await run.say("use an agent");
  await run.conversation.compact({ kind: "asked" });

  const answers = run.asked.filter(({ kind }) => kind === "answer");
  const users = answers[0]!.session;
  const ofSubagent = answers.filter(({ session }) => session !== users);
  expect(answers.filter(({ session }) => session === users).every(({ retention }) => retention === "long")).toBe(true);
  expect(ofSubagent).toHaveLength(1);
  expect(ofSubagent[0]!.retention).toBeUndefined();
  expect(run.summaries()[0]!.retention).toBe("none");
});

test("with an amount of tokens to compact at, a conversation compacts once it passes it", async () => {
  let at: number | undefined;
  await using run = await setUp({ compactAt: () => at });
  await run.long();
  expect(run.summaries()).toHaveLength(0);
  at = 30_000;
  await run.say("one more");
  await run.summaryAsked();
  expect(run.summaries()).toHaveLength(1);
});

test("a compaction asked for during an idle summary replaces it, and the idle one does not say it was stopped", async () => {
  await using run = await setUp();
  await run.long();
  run.clock.pass(56 * MINUTE);
  const release = run.holdSummaries();
  const idleOne = run.conversation.compact(idle);
  await run.summaryAsked();

  const askedOne = run.conversation.compact({ kind: "asked" });

  expect(await idleOne).toEqual({ kind: "replaced" });
  release();
  expect(await askedOne).toMatchObject({ kind: "compacted", reason: "asked" });
});

test("a session of one run asks for the short cache", async () => {
  await using run = await setUp({ longCache: false });
  await run.say("hello");
  expect(run.asked[0]!.retention).toBeUndefined();
});

test("a session with the short cache is summarized before that cache expires, not an hour later", async () => {
  await using run = await setUp({ longCache: false });
  await run.long();
  run.clock.pass(4 * MINUTE);
  expect(await run.conversation.compact(idle)).toEqual({ kind: "notDue" });
  run.clock.pass(0.7 * MINUTE);
  expect(await run.conversation.compact(idle)).toMatchObject({ kind: "compacted" });
});

test("a message during an idle summary does not start a second summary", async () => {
  let at: number | undefined;
  await using run = await setUp({ compactAt: () => at });
  await run.long();
  run.clock.pass(56 * MINUTE);
  const release = run.holdSummaries();
  const compacting = run.conversation.compact(idle);
  await run.summaryAsked();
  at = 30_000;

  await run.say("go on");

  expect(run.summaries()).toHaveLength(1);
  release();
  await compacting;
});

test("after the model changes, the answer of the earlier one sets no timer", async () => {
  await using run = await setUp();
  await run.long();
  expect(await run.conversation.idleDue()).toBeDefined();
  const switched = await run.switchModel("other");
  expect(await switched.idleDue()).toBeUndefined();
});

test("a stop that arrives as the compaction is asked for is kept", async () => {
  await using run = await setUp();
  await run.long();
  const compacting = run.conversation.compact({ kind: "asked" });
  await run.conversation.stopCompaction();
  expect(await compacting).toEqual({ kind: "stopped" });
  expect(run.summaries()).toHaveLength(0);
});

test("an automatic compaction has its price with its sizes, and keeps it", async () => {
  let at: number | undefined;
  await using run = await setUp({ compactAt: () => at, price: 0.31 });
  await run.long();
  at = 30_000;
  await run.say("one more");
  await run.summaryAsked();
  await run.say("and one");
  const { entries } = await run.agent.root.context(context);
  const summary = entries.find((entry) => entry.kind === "pi.compaction")!;
  const before = (summary.id - 1) as typeof summary.id;

  expect(await run.conversation.compactionSize(before, summary.id)).toMatchObject({ cost: 0.31 });
  expect(await run.conversation.compactionSize(before, summary.id)).toMatchObject({ cost: 0.31 });
});
