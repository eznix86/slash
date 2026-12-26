import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import type { Guard } from "~/agent/questions/asking.ts";
import type { Question } from "~/support/question.ts";
import { priced } from "~test/support/providers.ts";
import { until } from "~test/support/background.ts";
import { calling, handOver, play, reportsResults, resultsIn } from "~test/support/subagents.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const outsideEverything = "/usr/local/slash-test-never-written";

async function session(call: [string, object] | FauxResponseFactory, guard: Partial<Guard> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "slash-questions-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, "project");
  await mkdir(project);
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory =
    typeof call === "function"
      ? call
      : (request) => (resultsIn(request).length > 0 ? reportsResults(request) : calling(call));
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  models.setProvider(priced(faux.provider, 1));

  async function open({ followsCwd = false } = {}) {
    const agent = await openAgent(
      {
        ...fauxAgentOptions(directory, models, project),
        followsCwd,
        guard: { person: true, asksBeforeRisky: async () => true, costLimit: async () => undefined, ...guard },
      },
      context,
    );
    const conversation = conversationWith(agent);
    return Object.assign(conversation, { agent });
  }

  return { open, project };
}

type Conversation = Awaited<ReturnType<Awaited<ReturnType<typeof session>>["open"]>>;

async function asked(conversation: Conversation) {
  let questions: Question[] = await conversation.questions();
  while (questions.length === 0) questions = await conversation.questions(JSON.stringify(questions));
  return questions;
}

const database: [string, object] = [
  "ask_user",
  { question: "Which?", choices: ["a", "b"].map((label) => ({ label, explanation: "" })) },
];
const costly: [string, object] = ["bash", { command: "true" }];
const answered = async (conversation: Conversation) => (await conversation.lastExchange())?.answer ?? "";

test("a question is saved in the session, and whoever opens it again sees it", async () => {
  const { open } = await session(database);
  const first = await open();
  await first.submit({ text: "go", delivery: "prompt" });
  const [question] = await asked(first);
  await first[Symbol.asyncDispose]();

  await using again = await open();
  await again.resume();
  expect(await asked(again)).toEqual([question!]);
});

test("a question is answered once, the first answer counts", async () => {
  const { open } = await session(database);
  await using conversation = await open();
  const id = await conversation.submit({ text: "go", delivery: "prompt" });
  const [question] = await asked(conversation);
  await conversation.answer(question!.id, { kind: "chosen", labels: ["a"] });
  await conversation.answer(question!.id, { kind: "chosen", labels: ["b"] });
  await conversation.settled(id);
  expect(await answered(conversation)).toBe("The user chose: a");
  expect(await conversation.questions()).toEqual([]);
});

test("closing does not hang on a question that holds a model request", async () => {
  const { open } = await session(costly, { costLimit: async () => 0.5 });
  const conversation = await open();
  await conversation.submit({ text: "go", delivery: "prompt" });
  const [question] = await asked(conversation);
  expect(question).toMatchObject({ kind: "cost" });
  await conversation[Symbol.asyncDispose]();
});

test("in the global conversation a folder outside is asked once, whatever the program", async () => {
  const { open } = await session(["write", { path: join(outsideEverything, "a"), content: "x" }]);
  await using conversation = await open({ followsCwd: true });
  await conversation.submit({ text: "go", delivery: "prompt" });
  const [question] = await asked(conversation);
  expect(question).toMatchObject({ kind: "approval", verb: "Write", subject: join(outsideEverything, "a") });
  await conversation.answer(question!.id, { kind: "refused" });
  await conversation.waitUntilIdle();
  expect(await answered(conversation)).toContain("not allowed by the user. It did not run.");
});

const bash = (command: string): [string, object] => ["bash", { command }];
const write = (name: string): [string, object] => ["write", { path: join(outsideEverything, name), content: "x" }];

test("in the global conversation y allows one write, and the next one in that folder is asked", async () => {
  const { open } = await session((request) => {
    const done = resultsIn(request).length;
    if (done === 2) return reportsResults(request);
    return calling(write(done === 0 ? "a" : "b"));
  });
  await using conversation = await open({ followsCwd: true });
  await conversation.submit({ text: "go", delivery: "prompt" });
  const [first] = await asked(conversation);
  await conversation.answer(first!.id, { kind: "once" });
  const next = await until(async () => {
    const [question] = await conversation.questions();
    return question && question.id !== first!.id ? question : undefined;
  });
  expect(next).toMatchObject({ subject: join(outsideEverything, "b"), covers: `any change in ${outsideEverything}` });
});

test("a releases the queued questions that it covers, and leaves the others", async () => {
  const push = bash("git push origin main");
  const { open } = await session((request) =>
    resultsIn(request).length > 0 ? reportsResults(request) : calling(push, push, bash("git push upstream main")),
  );
  await using conversation = await open();
  await conversation.submit({ text: "go", delivery: "prompt" });
  const all = await until(async () => {
    const questions = await conversation.questions();
    return questions.length === 3 ? questions : undefined;
  });
  const covered = all.find((one) => one.kind === "approval" && one.covers === "git push origin main")!;
  await conversation.answer(covered.id, { kind: "always" });
  const left = await conversation.questions();
  expect(left.map((one) => one.kind === "approval" && one.covers)).toEqual(["git push upstream main"]);
});

test("a question for an unknown target offers no a, and an answer of a allows nothing", async () => {
  const remove = bash('rm -rf "$SOMEWHERE/x"');
  const { open } = await session((request) => {
    const done = resultsIn(request).length;
    return done === 2 ? reportsResults(request) : calling(remove);
  });
  await using conversation = await open();
  await conversation.submit({ text: "go", delivery: "prompt" });
  const [first] = await asked(conversation);
  expect(first).not.toHaveProperty("covers");
  await conversation.answer(first!.id, { kind: "always" });
  await until(async () => {
    const [question] = await conversation.questions();
    return question && question.id !== first!.id ? question : undefined;
  });
});

async function heldSubagents(count: number) {
  const limit = { dollars: undefined as number | undefined, checked: 0 };
  const waits = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done";
  const tasks = Array.from({ length: count }, (_, at) => ({ task: `look ${at}`, background: true }));
  const respond = play({
    parent: (request) => (resultsIn(request).length > 0 ? reportsResults(request) : handOver(...tasks)),
    child: (request) => (resultsIn(request).length > 0 ? reportsResults(request) : calling(bash(waits))),
  });
  const { open, project } = await session(respond, {
    asksBeforeRisky: async () => false,
    costLimit: async () => {
      if (limit.dollars !== undefined) limit.checked++;
      return limit.dollars;
    },
  });
  const conversation = await open();
  cleanups.push(async () => {
    await Bun.write(join(project, "go"), "");
    await conversation[Symbol.asyncDispose]();
  });
  await conversation.submit({ text: "go", delivery: "prompt" });
  await conversation.waitUntilIdle();
  limit.dollars = 0.000001;
  await Bun.write(join(project, "go"), "");
  await until(() => (limit.checked >= count ? true : undefined));
  await asked(conversation);
  return conversation;
}

test("two subagents over the limit do not wake each other", async () => {
  const conversation = await heldSubagents(2);
  const { desk, harness } = conversation.agent;
  let changes = 0;
  const count = () =>
    void desk.nextChange().then(() => {
      changes++;
      count();
    });
  const commits = async () => {
    for (let at = 0; at < 40; at++) await harness.commit(async () => {}, context);
  };
  await commits();
  count();
  await commits();
  expect(changes).toBeLessThan(3);
});

test("a new answer does not approve the cost that a subagent still waits on", async () => {
  const conversation = await heldSubagents(1);
  const before = await conversation.questions();
  await conversation.agent.desk.newAnswer(context);
  expect(await conversation.questions()).toEqual(before);
});
