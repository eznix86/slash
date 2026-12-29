import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { machinesFrom } from "~/agent/machines/open-machines.ts";
import type { Conversation } from "~/agent/conversation.ts";
import { type AgentOptions, openAgent } from "~/agent/open-agent.ts";
import { isAlive, until } from "~test/support/background.ts";
import { conversationWith, fauxAgentOptions, fauxModels } from "~test/support/faux-agent.ts";
import { startSshd } from "~test/support/sshd.ts";
import { calling, textOf } from "~test/support/subagents.ts";

setDefaultTimeout(60_000);

let directory: string;
const before = process.env.SLASH_SSH_CONFIG;
let sshd: Awaited<ReturnType<typeof startSshd>>;
beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "slash-move-")));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

type Calls = Parameters<typeof calling>;

async function open(callsFor: (prompt: string) => Calls, options: Partial<AgentOptions> = {}) {
  const { faux, models } = fauxModels({ id: "model", contextWindow: 200_000 });
  const respond: FauxResponseFactory = ({ messages }) => {
    const last = messages.findLast((message) => message.role !== "system")!;
    const text = textOf(last.content);
    const calls = last.role === "user" && text.startsWith("go") ? callsFor(text) : [];
    return calls.length > 0 ? calling(...calls) : fauxAssistantMessage("ok");
  };
  faux.setResponses(Array.from({ length: 500 }, () => respond));
  const agent = await openAgent({ ...fauxAgentOptions(directory, models), ...options }, context);
  const entries = async () => {
    const view = await agent.root.watch(context);
    await view.stop();
    return view.value.entries.flatMap((entry) => entry.model ?? []);
  };
  const said = async (role: "toolResult" | "user") =>
    (await entries()).filter((message) => message.role === role).map((message) => textOf(message.content));
  return { agent, conversation: conversationWith(agent), said };
}

async function steerAndMove(conversation: Conversation) {
  await conversation.submit({ text: "be brief", delivery: "steer" });
  return conversation.moveCommands();
}

async function quiet(conversation: Conversation) {
  await conversation.waitUntilIdle();
  let status = await conversation.status();
  while (status.jobs.length > 0 || status.isTelling || status.isRunning) {
    status = await conversation.status(JSON.stringify(status));
  }
  await conversation.waitUntilIdle();
}

const pidIn = (file: string) =>
  until(() => {
    const path = join(directory, file);
    const text = existsSync(path) ? readFileSync(path, "utf8").trim() : "";
    return text ? Number(text) : undefined;
  });

const sleeper = (file: string) => `echo $$ > ${file}; exec sleep 40`;

test("a command that ends while it is moved is told once, as its result or as a notice", async () => {
  const ran = (round: number) => `ran${1000 + round}`;
  const { agent, conversation, said } = await open((prompt) => {
    const round = Number(prompt.slice(3));
    const seconds = round === 0 ? 3 : 0.03;
    return [["bash", { command: `echo s > started${round}; sleep ${seconds}; echo ran$((1000 + ${round}))` }]];
  });
  await using _agent = agent;
  const moves = new Set<string>();
  for (let round = 0; round < 40; round++) {
    await conversation.submit({ text: `go ${round}`, delivery: "prompt" });
    await until(() => existsSync(join(directory, `started${round}`)) || undefined);
    await Bun.sleep((round % 20) * 4);
    moves.add(await steerAndMove(conversation));
    await quiet(conversation);
    if (round === 0) {
      expect([...moves]).toEqual(["sent"]);
      expect((await said("toolResult")).join()).toContain("runs in the background as command 1.");
    }
    const inFront = (await said("toolResult")).filter(
      (text) => text.includes(ran(round)) && !text.includes("runs in the background"),
    );
    const notices = (await said("user")).filter((text) => text.includes(ran(round)));
    expect({ round, told: inFront.length + notices.length }).toEqual({ round, told: 1 });
  }
});

test("with as many commands as can run, the command stays in front", async () => {
  const { agent, conversation, said } = await open((prompt) =>
    prompt === "go"
      ? Array.from({ length: 10 }, () => ["bash", { command: "sleep 40", background: true }])
      : [["bash", { command: `${sleeper("pid")}` }]],
  );
  await using _agent = agent;
  await conversation.submit({ text: "go", delivery: "prompt" });
  await conversation.waitUntilIdle();
  await conversation.submit({ text: "go front", delivery: "prompt" });
  const pid = await pidIn("pid");

  expect(await steerAndMove(conversation)).toBe("full");
  expect(isAlive(pid)).toBe(true);
  expect((await conversation.status()).jobs).toHaveLength(10);

  await conversation.stopJobs("user", 1);
  expect(await conversation.moveCommands()).toBe("sent");
  await until(async () =>
    (await said("toolResult")).some((text) => text.includes("as command 11")) ? true : undefined,
  );
  await conversation.stopJobs("user");
});

test("a moved command is stopped with the agent and told as interrupted after it", async () => {
  const command = () => [["bash", { command: sleeper("pid") }]] as Calls;
  const first = await open(command);
  await first.conversation.submit({ text: "go", delivery: "prompt" });
  const pid = await pidIn("pid");
  expect(await steerAndMove(first.conversation)).toBe("sent");
  await first.conversation.waitUntilIdle();
  await first.conversation[Symbol.asyncDispose]();
  await until(() => (isAlive(pid) ? undefined : true));

  const again = await open(command);
  await using _agent = again.agent;
  await again.conversation.submit({ text: "and now", delivery: "prompt" });
  await again.conversation.waitUntilIdle();
  expect((await again.said("user")).join("\n")).toContain("interrupted");
});

test("a second Enter says that the message waits while another call of the step runs", async () => {
  const { agent, conversation, said } = await open(() => [
    ["bash", { command: sleeper("pid") }],
    ["terminal", { action: "open", command: "cat", until: "never printed", timeout: 3 }],
  ]);
  await using _agent = agent;
  await conversation.submit({ text: "go", delivery: "prompt" });
  await pidIn("pid");

  expect(await steerAndMove(conversation)).toBe("waits");
  await until(
    async () =>
      (await said("toolResult")).some((text) => text.includes("runs in the background as command")) || undefined,
  );
  await conversation.stopJobs("user");
});

test("a job whose log cannot be written ends the command and is told as failed", async () => {
  const { agent, conversation, said } = await open(() => [["bash", { command: `echo early; ${sleeper("pid")}` }]]);
  await using _agent = agent;
  const log = join(directory, "session", "jobs", "1.log");
  await mkdir(join(directory, "session", "jobs"), { recursive: true });
  await writeFile(log, "", { mode: 0o400 });
  await conversation.submit({ text: "go", delivery: "prompt" });
  const pid = await pidIn("pid");

  await steerAndMove(conversation);
  await quiet(conversation);

  expect(isAlive(pid)).toBe(false);
  expect((await said("toolResult")).join()).toContain("EACCES");
  expect((await said("user")).join("\n")).toContain("ended · failed");
});

test("the end of a moved command names the file that holds its full output", async () => {
  const command = "seq 1 3000; echo s > pid; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.02; done";
  const { agent, conversation, said } = await open(() => [["bash", { command }]]);
  await using _agent = agent;
  await conversation.submit({ text: "go", delivery: "prompt" });
  await until(() => existsSync(join(directory, "pid")) || undefined);
  expect(await steerAndMove(conversation)).toBe("sent");
  await Bun.write(join(directory, "go"), "");
  await quiet(conversation);

  const [, path] = /Full output: (\S+)/.exec((await said("user")).join("\n"))!;
  expect((await Bun.file(path!).text()).trimEnd().split("\n")).toHaveLength(3000);
  await rm(path!);
});

test("a command on a machine moves, goes on there and is told", async () => {
  const machines = machinesFrom([{ host: "alpha", name: "web1", folder: directory }]);
  const command = "echo $$ > pid; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.02; done; echo went there";
  const { agent, conversation, said } = await open(() => [["bash", { machine: "web1", command }]], { machines });
  await using _agent = agent;
  await conversation.submit({ text: "go", delivery: "prompt" });
  const pid = await pidIn("pid");

  expect(await steerAndMove(conversation)).toBe("sent");
  await conversation.waitUntilIdle();
  expect(isAlive(pid)).toBe(true);
  expect((await said("toolResult")).join()).toContain("runs in the background on web1 as command 1");
  const [job] = (await conversation.status()).jobs;
  expect(job!.title).toStartWith("web1 · ");

  await Bun.write(join(directory, "go"), "");
  await quiet(conversation);
  expect((await said("user")).join("\n")).toMatch(/ended · exit 0 after [^\n]* It ran on web1\.[\s\S]*went there/);
  machines.close();
});
