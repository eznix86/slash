import { restoreEnv } from "~test/support/restore-env.ts";
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { LiveDoc } from "@earendil-works/pi-durable";
import { CurrentMachineDoc } from "~/agent/machines/current.ts";
import { machinesFrom } from "~/agent/machines/open-machines.ts";
import { type AgentOptions, openAgent } from "~/agent/open-agent.ts";
import { narrate, type Surface } from "~/agent/transcript/narrate.ts";
import type { ActivityStatus } from "~/console/components/activity.ts";
import { isAlive, until } from "~test/support/background.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { startSshd } from "~test/support/sshd.ts";
import { calling, isSubagent, type Request, resultsIn, taskOf, textOf } from "~test/support/subagents.ts";

setDefaultTimeout(60_000);

let directory: string;
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "slash-stop-")));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

type Calls = Parameters<typeof calling>;

const NO_RERUN = "Do not run it again unless the user asks.";
const NO_RESTART = "Do not start it again unless the user asks.";

async function open(calls: Calls, child: (request: Request) => Calls = () => [], options: Partial<AgentOptions> = {}) {
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory = (request) => {
    const last = request.messages.findLast((message) => message.role !== "system")!;
    if (isSubagent(request)) {
      const own = resultsIn(request).length === 0 ? child(request) : [];
      return own.length > 0 ? calling(...own) : fauxAssistantMessage("report");
    }
    return last.role === "user" && textOf(last.content) === "go" ? calling(...calls) : fauxAssistantMessage("went on");
  };
  faux.setResponses(Array.from({ length: 100 }, () => respond));
  const agent = await openAgent({ ...fauxAgentOptions(directory, models), ...options }, context);
  const conversation = conversationWith(agent);
  const results = async () => {
    const view = await agent.root.watch(context);
    await view.stop();
    return view.value.entries
      .flatMap((entry) => entry.model ?? [])
      .filter((message) => message.role === "toolResult")
      .map((message) => textOf(message.content));
  };
  const go = () => conversation.submit({ text: "go", delivery: "prompt" });
  return { agent, conversation, results, go };
}

const pidIn = (file: string) =>
  until(() => {
    const path = join(directory, file);
    const text = existsSync(path) ? readFileSync(path, "utf8").trim() : "";
    return text ? Number(text) : undefined;
  });

const sleeper = (file: string) => `echo before; echo $$ > ${file}; exec sleep 40`;

const bash = (command: string, options: object = {}) => ["bash", { command, ...options }] as Calls[number];

const agentCall = (task: string, options: object = {}) =>
  ["agent", { kind: "worker", title: task, task, ...options }] as Calls[number];

test("every command in front is stopped with its output, and the answer goes on", async () => {
  const { agent, conversation, results, go } = await open([bash(sleeper("first")), bash(sleeper("second"))]);
  await using _agent = agent;
  await go();
  const pids = [await pidIn("first"), await pidIn("second")];

  expect(await conversation.stopFront()).toEqual({ commands: 2, subagents: 0, settling: 0 });
  await conversation.waitUntilIdle();

  expect(pids.filter(isAlive)).toEqual([]);
  const told = await results();
  expect(told).toHaveLength(2);
  for (const text of told) {
    expect(text).toContain("before");
    expect(text).toContain(NO_RERUN);
    expect(text).not.toContain("[error]");
  }
  expect(await conversation.runFailure()).toBeUndefined();
});

test("a command that ignores SIGTERM is stopped too", async () => {
  const { agent, conversation, go } = await open([bash("trap '' TERM INT; echo $$ > pid; sleep 40")]);
  await using _agent = agent;
  await go();
  const pid = await pidIn("pid");

  expect(await conversation.stopFront()).toEqual({ commands: 1, subagents: 0, settling: 0 });
  await conversation.waitUntilIdle();
  await until(() => (isAlive(pid) ? undefined : true));
});

test("a command in the background goes on, and nothing in front is counted", async () => {
  const { agent, conversation, go } = await open([bash(sleeper("pid"), { background: true })]);
  await using _agent = agent;
  await go();
  const pid = await pidIn("pid");
  await conversation.waitUntilIdle();

  expect(await conversation.stopFront()).toEqual({ commands: 0, subagents: 0, settling: 0 });
  expect(isAlive(pid)).toBe(true);
  await conversation.stopJobs("user");
});

test("every subagent in front is stopped, also a waiting one, and their commands are not counted", async () => {
  const tasks = ["one", "two", "three", "four"];
  const { agent, conversation, results, go } = await open(
    tasks.map((task) => agentCall(task)),
    (request) => [bash(sleeper(taskOf(request)))],
  );
  await using _agent = agent;
  await go();
  const started = await until(() => {
    const found = tasks.filter((task) => existsSync(join(directory, task)));
    return found.length === 3 ? found : undefined;
  });
  const pids = await Promise.all(started.map(pidIn));

  expect(await conversation.stopFront()).toEqual({ commands: 0, subagents: 4, settling: 0 });
  await conversation.waitUntilIdle();

  await until(() => (pids.some(isAlive) ? undefined : true));
  const told = await results();
  expect(told).toHaveLength(4);
  for (const text of told) expect(text).toContain(NO_RESTART);
});

test("a background subagent goes on", async () => {
  const { agent, conversation, go } = await open([agentCall("behind", { background: true })], () => [
    bash(sleeper("pid")),
  ]);
  await using _agent = agent;
  await go();
  const pid = await pidIn("pid");
  await conversation.waitUntilIdle();

  expect(await conversation.stopFront()).toEqual({ commands: 0, subagents: 0, settling: 0 });
  expect(isAlive(pid)).toBe(true);
  expect(await conversation.subagents()).toHaveLength(1);
  await conversation.stopJobs("user");
});

test("a subagent stopped from the list of work tells the agent the same", async () => {
  const { agent, conversation, results, go } = await open([agentCall("one")], () => [bash(sleeper("pid"))]);
  await using _agent = agent;
  await go();
  await pidIn("pid");
  const [running] = await conversation.subagents();

  await conversation.stopSubagent(running!.id);
  await conversation.waitUntilIdle();

  expect((await results()).join()).toContain(NO_RESTART);
});

test("a command on a machine is stopped, and the result names the machine", async () => {
  const sshd = await startSshd();
  const before = process.env.SLASH_SSH_CONFIG;
  process.env.SLASH_SSH_CONFIG = sshd.config;
  const machines = machinesFrom([{ host: "alpha", name: "web1", folder: directory }]);
  try {
    const call = bash(sleeper("pid"), { machine: "web1" });
    const { agent, conversation, results, go } = await open([call], undefined, { machines });
    await using _agent = agent;
    await go();
    const pid = await pidIn("pid");

    expect(await conversation.stopFront()).toEqual({ commands: 1, subagents: 0, settling: 0 });
    await conversation.waitUntilIdle();

    await until(() => (isAlive(pid) ? undefined : true));
    expect((await results()).join()).toContain("The user stopped this command on web1.");
  } finally {
    machines.close();
    restoreEnv("SLASH_SSH_CONFIG", before);
    await sshd.stop();
  }
});

function judge(holds: (asked: number) => boolean) {
  const answer = Promise.withResolvers<boolean>();
  let asked = 0;
  return {
    asked: () => asked,
    answers: (asks = false) => answer.resolve(asks),
    guard: {
      person: true,
      costLimit: async () => undefined,
      asksBeforeRisky: () => (holds(++asked) ? answer.promise : Promise.resolve(false)),
    },
  };
}

test.each([
  ["after", 50],
  ["at the same moment as", 0],
])("a command whose judge answers %s the press never starts", async (_when, later) => {
  const held = judge(() => true);
  const { agent, conversation, results, go } = await open([bash("touch ran")], undefined, { guard: held.guard });
  await using _agent = agent;
  await go();
  await until(() => held.asked() || undefined);

  const stopping = conversation.stopFront();
  if (later === 0) held.answers();

  expect(await stopping).toEqual({ commands: 1, subagents: 0, settling: 0 });
  await Bun.sleep(later);
  held.answers();
  await conversation.waitUntilIdle();
  expect(existsSync(join(directory, "ran"))).toBe(false);
  const [told] = await results();
  expect(told).toContain("The user stopped this command.");
  expect(told).not.toContain("[error]");
  expect(await conversation.runFailure()).toBeUndefined();
});

test("a command that runs and one that is still judged are both stopped and counted", async () => {
  const held = judge((asked) => asked === 2);
  const calls = [bash(sleeper("first")), bash(sleeper("second"))];
  const { agent, conversation, results, go } = await open(calls, undefined, { guard: held.guard });
  await using _agent = agent;
  await go();
  await until(() => (held.asked() === 2 ? true : undefined));
  await until(() => ["first", "second"].some((file) => existsSync(join(directory, file))) || undefined);

  expect(await conversation.stopFront()).toEqual({ commands: 2, subagents: 0, settling: 0 });
  held.answers();
  await conversation.waitUntilIdle();

  expect(["first", "second"].filter((file) => existsSync(join(directory, file)))).toHaveLength(1);
  const told = await results();
  expect(told).toHaveLength(2);
  for (const text of told) expect(text).toContain(NO_RERUN);
});

test("the row says that Esc stops it while a command is still judged", async () => {
  const held = judge(() => true);
  const { agent, conversation, go } = await open([bash("true")], undefined, { guard: held.guard });
  await using _agent = agent;
  await go();
  await until(() => held.asked() || undefined);
  const shown: (boolean | undefined)[] = [];
  const surface = new Proxy({ working: (status: ActivityStatus) => void shown.push(status.isStoppable) } as object, {
    get: (known, name) => (known as Record<string, unknown>)[name as string] ?? (() => {}),
  }) as Surface;
  const watch = await agent.root.watch(context);
  await narrate(watch.value, surface).show(watch.value);
  await watch.stop();

  expect(shown).toEqual([true]);
  held.answers();
  await conversation.waitUntilIdle();
});

test("a command that was stopped while judged is not asked about", async () => {
  const held = judge(() => true);
  const { agent, conversation, go } = await open([bash("git push origin main")], undefined, { guard: held.guard });
  await using _agent = agent;
  await go();
  await until(() => held.asked() || undefined);

  await conversation.stopFront();
  await Bun.sleep(50);
  held.answers(true);
  await Bun.sleep(500);

  expect(await conversation.questions()).toEqual([]);
  await conversation.waitUntilIdle();
});

test("a sibling call that has already finished keeps its result, and the answer goes on", async () => {
  const calls = [bash("echo kept"), bash(sleeper("pid"))];
  const { agent, conversation, results, go } = await open(calls);
  await using _agent = agent;
  await go();
  await pidIn("pid");
  await until(async () => {
    const live = await agent.harness.snapshot(LiveDoc, agent.root.id, context);
    return live?.tools?.some((slot) => slot.status === "done") || undefined;
  });

  expect(await conversation.stopFront()).toEqual({ commands: 1, subagents: 0, settling: 0 });
  await conversation.waitUntilIdle();

  const told = await results();
  expect(told).toHaveLength(2);
  expect(told[0]).toContain("kept");
  expect(told[0]).not.toContain("The user stopped");
  expect(told[1]).toContain(NO_RERUN);
  expect(await conversation.runFailure()).toBeUndefined();
});

test("a subagent stopped between its call and its start never starts", async () => {
  const saved = [{ host: "alpha", name: "web1", folder: directory }];
  const gate = Promise.withResolvers<void>();
  let isHeld = false;
  let childRequests = 0;
  let isCalled = async () => false;
  const machines = machinesFrom(saved, {
    latest: async () => {
      if (await isCalled()) {
        isHeld = true;
        await gate.promise;
      }
      return saved;
    },
  });
  const counted = () => (childRequests++, [] as Calls);
  const { agent, conversation, results, go } = await open([agentCall("one")], counted, { machines });
  await using _agent = agent;
  await agent.harness.commit(async (tx) => {
    (await tx.doc(CurrentMachineDoc, agent.root.id)).machine = { name: "web1", host: "alpha" };
  }, context);
  isCalled = async () => {
    const live = await agent.harness.snapshot(LiveDoc, agent.root.id, context);
    return live?.tools?.some((slot) => slot.name === "agent" && slot.taskId !== undefined) === true;
  };
  await go();
  await until(() => isHeld || undefined);

  expect(await conversation.stopFront()).toEqual({ commands: 0, subagents: 1, settling: 0 });
  isCalled = async () => false;
  gate.resolve();
  await conversation.waitUntilIdle();

  expect(childRequests).toBe(0);
  expect((await results()).join()).toContain(NO_RESTART);
  machines.close();
});
