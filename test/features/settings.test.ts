import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

const DOWN = "\x1b[B";
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const save = (stored: object) => project.save(stored);
const saved = () => project.saved();
const open = (args: string[], env: Record<string, string> = {}) =>
  startInTerminal(project, args, { FAUX_SCRIPT: "chat", ...env });

test("without a terminal the settings are a name and a value per line, and notifications need a sender", async () => {
  const { stdout } = await project.run("report", ["settings"]);
  expect(stdout).toBe(
    "chat\toff\nmodel\talpha/small\nthinking\toff\nexplore-model\tconversation\nworker-model\tconversation\nsummary-model\tconversation\nask-first\ton\njudge-model\tautomatic\ninspect\ton\ninspect-model\tautomatic\nweb-search\t5 services\nsandbox\toff\ncost-limit\toff\ncompact-at\tdefault\ncompact-idle\t150K\nupdates\tautomatic\nmotion\ton\n",
  );
  const env = { ...project.env("report"), ALERT_FILE: join(project.root, "alerts") };
  const sender = Bun.spawn([...project.command, "g", "config"], {
    env,
    cwd: project.folder,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  expect((await finished(sender)).stdout).toContain("thinking\toff\nnotifications\ton\n");
});

test.each([[["details"]], [["details", "on"]]])(
  "the old words settings %j say that ctrl+o shows the details",
  async (words) => {
    const { stderr, exitCode } = await project.run("report", ["settings", ...words]);
    expect([stderr, exitCode]).toEqual(["Ctrl+O shows the details\n", 0]);
    expect(await project.saved()).toEqual({});
  },
);

test("in a chat, the old setting line says that ctrl+o shows the details and is not sent", async () => {
  const run = open(["-i"]);
  await run.shows("Ask anything");
  run.type("/settings details on\r");
  await run.shows("Ctrl+O shows the details");
  await run.shows("Ask anything", 2);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain("has seen");
});

test("a script sets each setting by name and value", async () => {
  const set = async (name: string, value: string) => (await project.run("report", ["settings", name, value])).stderr;
  expect(await set("chat", "on")).toBe("chat: on\n");
  expect(await set("model", "big")).toBe("model: alpha/big\n");
  expect(await set("worker-model", "alpha/shared")).toBe("worker-model: alpha/shared\n");
  expect(await saved()).toEqual({
    chatByDefault: true,
    model: { provider: "alpha", modelId: "big" },
    workerModel: { provider: "alpha", modelId: "shared" },
  });
  await set("worker-model", "conversation");
  expect((await saved()).workerModel).toBeNull();
});

test("inspect is switched, and the model that reads is a chat model, ask or automatic", async () => {
  const set = async (name: string, value: string) => (await project.run("report", ["settings", name, value])).stderr;
  expect(await set("inspect", "off")).toBe("inspect: off\n");
  expect(await set("inspect-model", "ask")).toBe("inspect-model: ask\n");
  expect(await set("inspect-model", "alpha/big")).toBe("inspect-model: alpha/big\n");
  expect(await set("inspect-model", "alpha/judge")).toContain("No connected model alpha/judge");
  expect((await saved()).inspectModel).toEqual({ provider: "alpha", modelId: "big" });
});

test("the old name risky-actions sets ask-first, and the judge model can be chosen and unset", async () => {
  const set = async (name: string, value: string) => (await project.run("report", ["settings", name, value])).stderr;
  expect(await set("risky-actions", "off")).toBe("ask-first: off\n");
  expect(await set("judge-model", "alpha/judge")).toBe("judge-model: alpha/judge\n");
  expect((await saved()).judgeModel).toEqual({ provider: "alpha", modelId: "judge" });
  expect(await set("judge-model", "automatic")).toBe("judge-model: automatic\n");
  const stored = { asksBeforeRisky: false, judgeModel: "automatic", sandbox: "off" };
  expect(await project.read("settings.json")).toEqual(stored);
});

test("the screen lists what is always allowed, and enter removes it", async () => {
  const allowed = [{ key: "a", covers: "git push origin main" }];
  await Bun.write(join(project.home, "allowed.json"), JSON.stringify(allowed));
  const run = open(["config"]);
  await run.shows("Always allowed");
  run.type(DOWN.repeat(14) + "\r");
  await run.shows("git push origin main");
  run.type("\r");
  await run.shows("esc close", 2);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain("Always allowed");
  expect(await project.read("allowed.json")).toEqual([]);
});

test.each([
  [
    ["colour", "red"],
    "No setting colour. The settings are chat, model, thinking, explore-model, worker-model, summary-model, ask-first, judge-model, inspect, inspect-model, web-search, sandbox, cost-limit, compact-at, compact-idle, updates, motion.",
  ],
  [
    ["notifications", "on"],
    "No setting notifications. The settings are chat, model, thinking, explore-model, worker-model, summary-model, ask-first, judge-model, inspect, inspect-model, web-search, sandbox, cost-limit, compact-at, compact-idle, updates, motion.",
  ],
  [["chat", "yes"], "chat is on or off, not yes."],
  [["model", "none"], "No connected model none. The connected models are alpha/small, alpha/big, alpha/shared."],
  [["thinking", "high"], "alpha/small has no thinking levels."],
])("settings %j is refused and nothing is saved", async (args, reason) => {
  const { stderr, exitCode } = await project.run("report", ["settings", ...args]);
  expect(stderr).toBe(`/: ${reason}\n`);
  expect(exitCode).toBe(1);
  expect(await project.saved()).toEqual({});
});

test("subagent-model says what replaces it, and saves nothing", async () => {
  const { stderr, exitCode } = await project.run("report", ["settings", "subagent-model", "alpha/big"]);
  expect(stderr).toBe("explore-model and worker-model replace subagent-model\n");
  expect(exitCode).toBe(0);
  expect(await project.saved()).toEqual({});
});

test("the screen shows every value, changes a switch with enter and space, and closes with esc", async () => {
  const run = open(["settings"]);
  await run.shows("esc close");
  expect(run.display()).toBe(
    [
      "Settings",
      "",
      "General",
      "› Chat by default        off",
      "    / <prompt> stays open as a chat. --once runs once",
      "  Web search             5 services",
      "  Updates                automatic",
      "  Motion                 on",
      "",
      "Models",
      "  Default model          small · Alpha",
      "  Thinking               off",
      "  Explore model          same as the conversation",
      "  Worker model           same as the conversation",
      "  Summary model          same as the conversation",
      "",
      "Safety",
      "  Ask first              on",
      "  Judge model            automatic",
      "  Inspect installs       on",
      "  Inspect model          automatic",
      "  Sandbox                off",
      "",
      "Cost and size",
      "  Cost limit per answer  off",
      "  Compact at             default",
      "  Compact when idle      150K",
      "",
      "↑↓ select · enter or space change · esc close",
    ].join("\n"),
  );
  run.type(" ");
  await run.shows("› Chat by default        on");
  run.type(DOWN.repeat(9));
  run.type("\r");
  await run.shows("› Ask first              off");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toEqual({ chatByDefault: true, asksBeforeRisky: false });
});

test("enter on the models opens their lists, and on the thinking the levels of the default model", async () => {
  const run = open(["config"], { FAUX_THINKING: "1" });
  await run.shows("esc close");
  run.type(DOWN.repeat(4) + "\r");
  await run.shows("Default model\r\n");
  run.type(DOWN + "\r");
  await run.shows("Thinking for big");
  run.type(DOWN + "\r");
  await run.shows("› Default model          big");
  run.type(DOWN + "\r");
  await run.shows("Thinking for big", 2);
  run.type("\x1b");
  await run.shows("› Thinking");
  run.type(DOWN + "\r");
  await run.shows("Explore model\r\n");
  run.type(DOWN + "\r");
  await run.shows("› Explore model          small");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toEqual({
    model: { provider: "alpha", modelId: "big" },
    thinking: { "alpha/big": "minimal" },
    exploreModel: { provider: "alpha", modelId: "small" },
  });
});

test("in a chat, /settings says what counts at once, and the chat goes on", async () => {
  const run = open(["-i", "first"]);
  await run.shows("Ask anything");
  run.type("/settings\r");
  await run.shows("esc close");
  run.type(DOWN.repeat(4) + "\r");
  await run.shows("Default model\r\n");
  run.type(DOWN + "\r");
  await run.shows("› Default model          big");
  run.type(DOWN.repeat(5) + " ");
  await run.shows("› Ask first              off");
  run.type("\x1b");
  await run.shows("Counts now: Ask first · From the next run: Default model");
  run.type("second\r");
  await run.shows("small has seen 2: second");
  await run.shows("· CH ");
  await run.shows("Ask anything", 3);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("with chat by default a prompt is answered and the chat stays open", async () => {
  await save({ chatByDefault: true });
  const run = open(["first"]);
  await run.shows("small has seen 1: first");
  await run.shows("Ask anything");
  run.type("second\r");
  await run.shows("small has seen 2: second");
  await run.shows("· CH ");
  await run.shows("Ask anything", 2);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test.each([
  ["--once", ["--once", "first"], {}],
  ["a script", ["first"], { JOB_CONTROL: "off" }],
])("with chat by default, %s still runs once", async (_name, args, env) => {
  await save({ chatByDefault: true });
  const run = open(args, env as Record<string, string>);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("small has seen 1: first");
  expect(run.screen()).not.toContain("Ask anything");
});

test("with chat by default, piped output, piped input and no terminal stay single runs", async () => {
  await save({ chatByDefault: true });
  expect((await project.run("report", ["first"])).stdout).toBe("small has seen 1: first\n");
  for (const redirect of ["| cat", "< /dev/null"]) {
    const shell = ["sh", "-c", `"${process.execPath}" "${project.command[1]}" next ${redirect}`];
    const run = startInTerminal({ ...project, command: shell }, [], { FAUX_SCRIPT: "chat" });
    expect(await run.child.exited).toBe(0);
    expect(run.screen()).not.toContain("Ask anything");
  }
});
