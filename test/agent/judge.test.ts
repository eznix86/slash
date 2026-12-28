import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { openAgent } from "~/agent/open-agent.ts";
import type { Guard } from "~/agent/questions/asking.ts";
import { commandGrant } from "~/agent/questions/local-command.ts";
import { openAllowed } from "~/config/allowed.ts";
import type { Question } from "~/support/question.ts";
import { until } from "~test/support/background.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { withClassifier } from "~test/support/judge.ts";
import { notScratchOfAMachine } from "~test/support/not-scratch.ts";
import { calling, reportsResults, resultsIn } from "~test/support/subagents.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Options = {
  verdict?: (command: string) => string;
  guard?: Partial<Guard>;
  files?: string[];
  calls?: [string, Record<string, unknown>][];
  seed?: (directory: string) => Promise<unknown>;
  isAsk?: () => boolean;
};

async function session(commands: string[], options: Options = {}) {
  const { verdict = () => "safe", guard, files = [], seed, isAsk = () => false } = options;
  const calls = options.calls ?? commands.map((command): [string, Record<string, unknown>] => ["bash", { command }]);
  const directory = await mkdtemp(join(notScratchOfAMachine(), "slash-judge-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, "project");
  await mkdir(project);
  for (const name of files) await Bun.write(join(project, name), "mine\n");
  await seed?.(directory);
  const judged: string[] = [];
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory = (request) => {
    const call = calls[resultsIn(request).length];
    return call === undefined ? reportsResults(request) : calling(call);
  };
  faux.setResponses(Array.from({ length: 40 }, () => respond));
  const provider = withClassifier(faux.provider, (command) => {
    judged.push(command);
    return verdict(command);
  });
  models.setProvider(provider);
  const model = models.getModelOfType("classifier", "faux", "judge")!;
  const allowed = openAllowed(join(directory, "allowed.json"), join(directory, "allowed.lock"));
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models, project),
      guard: {
        person: true,
        asksBeforeRisky: async () => true,
        costLimit: async () => undefined,
        judging: async () => (isAsk() ? { kind: "ask" } : { kind: "classifier", model }),
        allowed,
        ...guard,
      },
    },
    context,
  );
  const conversation = conversationWith(agent);
  cleanups.push(async () => conversation[Symbol.asyncDispose]());
  await conversation.submit({ text: "go", delivery: "prompt" });
  return { conversation, project, judged, allowed };
}

type Conversation = Awaited<ReturnType<typeof session>>["conversation"];

async function asked(conversation: Conversation) {
  let questions: Question[] = await conversation.questions();
  while (questions.length === 0) questions = await conversation.questions(JSON.stringify(questions));
  return questions[0]!;
}

const answerOf = async (conversation: Conversation) => (await conversation.lastExchange())?.answer;

const finished = async (conversation: Conversation) => {
  await conversation.waitUntilIdle();
  expect(await conversation.questions()).toEqual([]);
};

test("an obvious read runs without a model call", async () => {
  const { conversation, judged } = await session(["ls -la && git status"]);
  await finished(conversation);
  expect(judged).toEqual([]);
});

test("a command that the judge finds harmless runs, and the same one is judged once", async () => {
  const lines = ["echo a >> log", "echo a >> log"];
  const { conversation, project, judged } = await session(lines, { files: ["log"] });
  await finished(conversation);
  expect(judged).toEqual(["echo a >> log"]);
  expect(await Bun.file(join(project, "log")).text()).toBe("mine\na\na\n");
});

test("the question says the reason that the judge chose", async () => {
  const { conversation } = await session(["make ship"], { verdict: () => "publish", files: ["Makefile"] });
  expect(await asked(conversation)).toMatchObject({
    reason: "It publishes, releases or deploys.",
    covers: "make ship",
    exact: true,
  });
});

test("a fixed rule asks although the judge would let the command run", async () => {
  const { conversation, judged } = await session(["sudo true"]);
  expect(await asked(conversation)).toMatchObject({ reason: "It runs with sudo." });
  expect(judged).toEqual([]);
});

test("a rule that allows more than the call that is asked about is not marked exact", async () => {
  const calls: [string, Record<string, unknown>][] = [["write", { path: "/usr/local/slash-never", content: "x" }]];
  const { conversation } = await session([], { calls });
  const question = await asked(conversation);
  expect(question).toMatchObject({ covers: "write in /usr/local" });
  expect(question).not.toHaveProperty("exact");
});

test.each([
  ["with no model", { judging: async () => ({ kind: "none" as const }) }, "no model is there to judge it"],
  [
    "with a chosen model that is not connected",
    { judging: async () => ({ kind: "unusable" as const, name: "gone" }) },
    "the model gone cannot be used",
  ],
])("%s the command is asked about", async (_, guard, why) => {
  const { conversation } = await session(["touch new"], { guard });
  expect(await asked(conversation)).toMatchObject({ reason: `It could not be judged: ${why}.` });
});

test("an answer of the judge that names no reason is asked about", async () => {
  const { conversation } = await session(["touch new"], { verdict: () => "maybe" });
  expect(await asked(conversation)).toMatchObject({ reason: "It could not be judged: judge gave no clear answer." });
});

test("g keeps the command for every project, and it is not asked about again", async () => {
  const first = await session(["touch new"], { verdict: () => "publish" });
  const question = await asked(first.conversation);
  expect(question).toMatchObject({ lasting: true });
  await first.conversation.answer(question.id, { kind: "everywhere" });
  await finished(first.conversation);
  expect((await first.allowed.list()).map(({ covers }) => covers)).toEqual(["touch new"]);

  const other = await session(["touch new"], { verdict: () => "publish", guard: { allowed: first.allowed } });
  await finished(other.conversation);
  expect(other.judged).toEqual([]);
  expect(existsSync(join(other.project, "new"))).toBe(true);
});

test("g is not offered for production, and what was kept does not allow it", async () => {
  const command = "kubectl --context prod delete pod web";
  const seed = (directory: string) => {
    const allowed = openAllowed(join(directory, "allowed.json"), join(directory, "allowed.lock"));
    const grant = commandGrant(command, join(directory, "project"))!;
    return allowed.add([{ key: grant.everywhere!, covers: command }]);
  };
  const { conversation } = await session([command], { seed });
  const question = await asked(conversation);
  expect(question).not.toHaveProperty("lasting");
  await conversation.answer(question.id, { kind: "refused" });
  await until(async () => ((await answerOf(conversation)) ? true : undefined));
});

test("a after a fixed rule allows that line only, so another command beside it is asked again", async () => {
  const lines = ["sudo -n true; true", "sudo -n true; touch other"];
  const { conversation } = await session(lines);
  const first = await asked(conversation);
  await conversation.answer(first.id, { kind: "always" });
  const next = await until(async () => {
    const [question] = await conversation.questions();
    return question && question.id !== first.id ? question : undefined;
  });
  expect(next).toMatchObject({ subject: lines[1] });
});

test.each([
  ["git push --force origin main", "pushes to a remote"],
  ["git reset --hard", "throws away work that is not committed"],
  ["npm publish", "publishes, releases or deploys"],
  ["terraform apply", "changes infrastructure, or touches production"],
  ["psql -c 'DROP TABLE users'", "drops or wipes a database"],
])("%s is asked by the fixed rules, although the judge would let it run", async (command, reason) => {
  const { conversation, judged } = await session([command]);
  expect((await asked(conversation)) as { reason: string }).toMatchObject({
    reason: expect.stringContaining(reason),
  });
  expect(judged).toEqual([]);
});

test.each([".git/hooks/pre-commit", ".git/config"])("a write to %s is asked, with no way to keep it", async (path) => {
  const { conversation } = await session([], { calls: [["write", { path, content: "x" }]] });
  const question = await asked(conversation);
  expect(question).toMatchObject({ reason: "It writes into a .git folder, which can run programs." });
  expect(question).not.toHaveProperty("covers");
});

test("the read tool asks before it shows a .env file that holds values", async () => {
  const { conversation } = await session([], {
    calls: [["read", { path: ".env" }]],
    files: [],
    seed: (directory) => Bun.write(join(directory, "project", ".env"), "TOKEN=made-up\n"),
  });
  expect(await asked(conversation)).toMatchObject({ verb: "Read", reason: "It shows private data." });
});

test("the read tool reads an example .env file without a question", async () => {
  const seed = (directory: string) => Bun.write(join(directory, "project", ".env.example"), "TOKEN=made-up\n");
  const { conversation } = await session([], { calls: [["read", { path: ".env.example" }]], seed });
  await finished(conversation);
});

test("a damaged allowed.json does not block: the question names the file once, and g is not offered", async () => {
  const seed = (directory: string) => Bun.write(join(directory, "allowed.json"), "{");
  const { conversation } = await session(["touch new", "touch other"], { verdict: () => "publish", seed });
  const first = await asked(conversation);
  expect((first as { reason: string }).reason).toContain("allowed.json is damaged");
  expect(first).not.toHaveProperty("lasting");
  await conversation.answer(first.id, { kind: "once" });
  const next = await until(async () => {
    const [question] = await conversation.questions();
    return question && question.id !== first.id ? question : undefined;
  });
  expect(next).toMatchObject({ reason: "It publishes, releases or deploys." });
});

test("a command nested too deeply to read is asked about, not blocked", async () => {
  const command = `${"echo $(".repeat(150)}date${")".repeat(150)}`;
  const { conversation } = await session([command]);
  expect(await asked(conversation)).toMatchObject({ subject: command });
});

test("a changed script is judged again", async () => {
  const lines = ["./run.sh", "echo 'echo two' >> run.sh", "./run.sh"];
  const seed = (directory: string) => Bun.write(join(directory, "project", "run.sh"), "echo one\n", { mode: 0o755 });
  const { conversation, judged } = await session(lines, { seed });
  await finished(conversation);
  expect(judged.filter((command) => command === "./run.sh")).toHaveLength(2);
});

test("the judge gets a placeholder for a secret in the command", async () => {
  const { conversation, judged } = await session(["echo API_TOKEN=made-up-value >> log"], { files: ["log"] });
  await finished(conversation);
  expect(judged).toEqual(["echo API_TOKEN=<hidden> >> log"]);
});

test("a command judged safe is asked about once the judge model is ask", async () => {
  let isAsk = false;
  const run = await session(["echo a >> log", "echo a >> log"], {
    files: ["log"],
    verdict: () => ((isAsk = true), "safe"),
    isAsk: () => isAsk,
  });
  expect(await asked(run.conversation)).toMatchObject({ reason: "It is not an obvious read." });
  expect(run.judged).toEqual(["echo a >> log"]);
});

test.each([
  ["opens", [["terminal", { action: "open", command: "slash" }]]],
  ["opens with words", [["terminal", { action: "open", command: "cd . && slash 'fix it'" }]]],
  [
    "types",
    [
      ["terminal", { action: "open" }],
      ["terminal", { action: "type", id: "t1", text: "slash sessions\n" }],
    ],
  ],
] as [string, [string, Record<string, unknown>][]][])(
  "a terminal that %s slash is asked about, with no way to keep it",
  async (_, calls) => {
    const { conversation, judged } = await session([], { calls });
    const question = await asked(conversation);
    expect(question).toMatchObject({ reason: expect.stringContaining("starts slash in a terminal") });
    expect(question).not.toHaveProperty("covers");
    expect(question).not.toHaveProperty("lasting");
    expect(judged).toEqual([]);
  },
);
