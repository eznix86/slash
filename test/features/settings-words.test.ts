import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { HELP, readAction } from "~/commands/command-line/command-line.ts";
import { asked, background, hostsOver, openFirst, release, shown } from "~test/support/open-task.ts";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const save = (stored: object) => Bun.write(join(project.home, "settings.json"), JSON.stringify(stored));
const saved = () => project.read("settings.json");
const open = (args: string[]) => startInTerminal(project, args, { FAUX_SCRIPT: "chat" });
const read = (...argv: string[]) => readAction(argv, { readPiped: async () => "", stdinIsTerminal: true });

test("a setting name without a value prints the present value and calls no model", async () => {
  expect(await project.run("report", ["settings", "chat"])).toEqual({
    stdout: "chat\toff\n",
    stderr: "",
    exitCode: 0,
  });
  expect((await project.run("report", ["config", "Model"])).stdout).toBe("model\talpha/small\n");
  expect((await read("settings", "colour")).kind).toBe("prompt");
});

test("in a chat, /settings with a name reads or sets it, and other words go to the model", async () => {
  const run = open(["-i"]);
  await run.shows("Ask anything");
  run.type("/settings chat\r");
  await run.shows("chat: off");
  await run.shows("Ask anything", 2);
  run.type("/ settings chat on\r");
  await run.shows("chat: on");
  await run.shows("From the next run: Chat by default");
  await run.shows("Ask anything", 3);
  run.type("/settings chat maybe\r");
  await run.shows("chat is on or off, not maybe.");
  await run.shows("Ask anything", 4);
  run.type("/settings colour red\r");
  await run.shows("small has seen 1: /settings colour red");
  await run.shows("Ask anything", 5);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toEqual({ chatByDefault: true });
});

test("with chat by default, a ! behind a space is text for the model, as in a single run", async () => {
  await save({ chatByDefault: true });
  const run = open([" !ls"]);
  await run.shows("small has seen 1: !ls");
  await run.shows("Ask anything");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a chat that comes back from a visit that failed keeps its model", async () => {
  await background(project, "held");
  await asked(project);
  const other = await openFirst(project);
  await other.shows("Thinking");
  const run = open(["-i"]);
  await run.shows("Ask anything");
  run.type("/settings model big\r");
  await run.shows("From the next run: Default model");
  await run.shows("Ask anything", 2);
  run.type("/tasks\r");
  await shown(run, "esc back");
  run.type("\r");
  await run.shows("Task 1 is open on another screen");
  await shown(run, /Task 1 is open on another screen[\s\S]*Ask anything/);
  run.type("second\r");
  await run.shows("small has seen 1: second");
  await shown(run, /small has seen 1: second[\s\S]*Ask anything/);
  run.type("/new\r");
  await shown(run, /› \/new\n[\s\S]*new session[\s\S]*Ask anything/);
  run.type("third\r");
  await run.shows("big has seen 1: third");
  await shown(run, /big has seen 1: third[\s\S]*Ask anything/);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
  await release(project);
  await other.shows("Ask anything");
  other.type("\x1b");
  expect(await other.child.exited).toBe(0);
  await hostsOver(project);
});

test.each([
  ["notifications", "yes", ["notifications", "off"], "/ settings notifications off"],
  ["chatByDefault", "on", ["chat", "off"], "/ settings chat off"],
  ["model", "opus", ["model", "big"], "/ settings model <model>"],
  ["subagentModel", 3, ["subagent-model", "conversation"], "/ settings subagent-model conversation"],
])("a wrong value of %s is repaired by the command that the error names", async (key, value, args, named) => {
  await save({ showDetails: true, [key]: value });
  const env = { ...project.env("report"), ALERT_FILE: join(project.root, "alerts") };
  const run = (words: string[]) =>
    finished(
      Bun.spawn([...project.command, "settings", ...words], {
        cwd: project.folder,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
  expect((await run([])).stderr).toContain(named);
  expect((await run(args)).exitCode).toBe(0);
  expect((await run([])).exitCode).toBe(0);
  expect((await saved()).showDetails).toBe(true);
});

test("a command that is refused leaves the wrong value as it is", async () => {
  await save({ chatByDefault: "on" });
  expect((await project.run("report", ["settings", "chat", "maybe"])).exitCode).toBe(1);
  expect(await saved()).toEqual({ chatByDefault: "on" });
});

test("--once without a prompt is misuse, and the help says where options stand", async () => {
  const reason = "--once needs a prompt";
  for (const argv of [["n", "--once"], ["--once"], ["g", "--once"]]) {
    expect(await read(...argv)).toEqual({ kind: "misused", reason });
  }
  expect(HELP).toContain("Options stand before the prompt.");
});

test("in a chat, a change of updates counts from the next chat", async () => {
  const run = open(["-i"]);
  await run.shows("Ask anything");
  run.type("/settings updates off\r");
  await run.shows("From the next chat: Updates");
  await run.shows("Ask anything", 2);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});
