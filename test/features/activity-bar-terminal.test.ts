import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { command, DOWN, ESC, gated, subagent, useBar } from "~test/support/bar.ts";
import { pidsIn } from "~test/support/jobs.ts";

setDefaultTimeout(40_000);
const { project, open, start } = useBar();

const OPENS = "enter opens · x twice stops · esc back";
const TYPES = "enter types in it · ctrl+] leaves · x twice stops · esc back";
const ENDED = "t1 has ended · enter goes back";
const CTRL_RIGHT_BRACKET = "\x1d";

const terminal = (line = "echo ready; cat") =>
  ["terminal", { action: "open", command: line, until: "ready" }] as [string, object];

const withTerminal = [{ calls: [terminal()] }, { text: "Opened." }];

type Run = ReturnType<typeof start>;

const environment = () => ({ HOME: project().root });

const chat = (steps: Parameters<typeof start>[1], env: Record<string, string> = {}) =>
  start(["-i", "go"], steps, { ...environment(), ...env });

function modes(run: Run) {
  const isOn = (mode: string) => run.raw().lastIndexOf(`\x1b[?${mode}h`) > run.raw().lastIndexOf(`\x1b[?${mode}l`);
  return { otherScreen: isOn("1049"), bracketedPaste: isOn("2004"), cursor: isOn("25") };
}

const IN_THE_LIST = { otherScreen: true, bracketedPaste: true, cursor: false };
const AT_THE_PROMPT = { otherScreen: false, bracketedPaste: true, cursor: false };
const IN_THE_SHELL = { otherScreen: false, bracketedPaste: false, cursor: true };

function written(run: Run, part: string, from: number) {
  return until(() => (run.raw().slice(from).replaceAll("\r", "").includes(part) ? true : undefined)).catch(() => {
    throw new Error(`Never wrote ${JSON.stringify(part)}:\n${run.display()}`);
  });
}

async function visit(run: Run) {
  const from = run.raw().length;
  run.type("\r");
  await written(run, "\x1b[?1049h", from);
  await written(run, "ready", run.raw().indexOf("\x1b[?1049h", from));
}

const openedDuringRun = (run: Run) => run.shown(/Opened a terminal[\s\S]*1 terminal +↓ open/);

async function openList(run: Run) {
  run.type(DOWN);
  await run.shown(TYPES);
}

async function echoed(run: Run, line: string) {
  const from = run.raw().length;
  run.type(`${line}\r`);
  await written(run, `${line}\n${line}`, from);
}

test("the bar counts a terminal, the list opens it, and ctrl+] comes back to the list", async () => {
  const run = chat([{ calls: [terminal(), subagent("wait find the login code")] }, { text: "Opened." }]);
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 agent · 1 terminal +↓ open/);
  run.type("/tasks\r");
  const list = await run.shown(/1 step[\s\S]*enter opens/);
  expect(list).toMatch(/Agents\n› worker.*\n {2}Terminals\n {2}t1 echo ready; cat +\d+s\n/);
  run.type(DOWN);
  await run.shown(TYPES);

  await visit(run);
  await echoed(run, "hello");
  run.type(CTRL_RIGHT_BRACKET);
  const back = await run.shown(/Left the terminal\. Its program goes on\n+enter types in it/);
  expect(back).toContain("› t1 echo ready; cat");
  expect(back).not.toContain("hello");
  expect(modes(run)).toEqual(IN_THE_LIST);

  run.type(ESC);
  await run.shown(/^(?![\s\S]*esc back)[\s\S]*Ask anything/);
  expect(modes(run)).toEqual(AT_THE_PROMPT);
  run.type("\x1b[200~one\rtwo\x1b[201~");
  await run.shown("› one\n  two");
  run.type("\x15\x7f\x7f\x7f\x7f");
  await run.shown("Ask anything");
  run.type("\x04");
  await run.shown("Ctrl+D again stops 1 agent and 1 terminal");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
  expect(modes(run)).toEqual(IN_THE_SHELL);
});

test("no key is lost or misplaced when typed together with the way in or out", async () => {
  const run = chat([{ calls: [terminal(), command(gated())] }, { text: "Opened." }]);
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 command · 1 terminal +↓ open/);
  run.type(DOWN);
  await run.shown(OPENS);
  run.type(DOWN);
  await run.shown(TYPES);
  const from = run.raw().length;
  run.type("\rxx\r");
  await written(run, "xx\nxx", from);
  run.type(`${CTRL_RIGHT_BRACKET}\x1b[A`);
  await run.shown(/› echo \$\$[\s\S]*Left the terminal/);
  await open("go");
});

test("a program that ends during the visit leads back to the list, which says so", async () => {
  const run = chat([{ calls: [terminal("echo ready; read x; exit 3")] }, { text: "Opened." }]);
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 terminal +↓ open/);
  await openList(run);
  await visit(run);
  run.type("q\r");
  await run.shown(ENDED);
  run.type("x");
  run.type("x\r");
  await run.shown(/Nothing is running\n+The program ended · exit 3\n+esc back/);
  expect(modes(run)).toEqual(IN_THE_LIST);
  run.type(ESC);
  await run.shown(/^(?![\s\S]*esc back)[\s\S]*Ask anything/);
  expect(modes(run)).toEqual(AT_THE_PROMPT);
  expect(run.display()).not.toContain("› x");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("ctrl+c goes to the program in the visit, then goes back and leaves", async () => {
  const run = chat(withTerminal);
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 terminal +↓ open/);
  await openList(run);
  await visit(run);
  run.type("\x03");
  await run.shown(ENDED);
  run.type("\x03");
  run.type("\r");
  await run.shown("The program ended");
  run.type("\x03");
  await run.shown(/^(?![\s\S]*esc back)[\s\S]*Ask anything/);
  expect(run.child.exitCode).toBeNull();
  run.type("\x03");
  expect(await run.child.exited).toBe(0);
  expect(modes(run)).toEqual(IN_THE_SHELL);
});

test("the run goes on during a visit, and what it printed is shown after the list", async () => {
  const steps = [
    { calls: [terminal()] },
    { gate: "first", calls: [["bash", { command: "echo step-one; touch ran-one" }] as [string, object]] },
    { gate: "second", text: "The last words." },
  ];
  const run = chat(steps);
  await openedDuringRun(run);
  await openList(run);
  const from = run.raw().length;
  await visit(run);
  await open("first");
  await until(() => existsSync(join(project().folder, "ran-one")) || undefined);
  await open("second");
  await echoed(run, "meanwhile");
  expect(run.raw().slice(from)).not.toContain("step-one");
  run.type(CTRL_RIGHT_BRACKET);
  await run.shown(/the answer is ready\n+enter types in it/);
  expect(run.display()).not.toContain("The last words.");
  run.type(ESC);
  const main = await run.shown(/The last words\.[\s\S]*Ask anything/);
  expect(main.match(/Ran echo step-one/g)).toHaveLength(1);
  expect(main).not.toContain("meanwhile");
  expect(modes(run)).toEqual(AT_THE_PROMPT);
});

test("a question of the run waits for the end of the visit and of the list", async () => {
  const question = {
    question: "Which database?",
    choices: [
      { label: "Postgres", explanation: "there" },
      { label: "SQLite", explanation: "small" },
    ],
  };
  const steps = [
    { calls: [terminal()] },
    { gate: "ask", calls: [["ask_user", question] as [string, object]] },
    { text: "Chosen." },
  ];
  const run = chat(steps);
  await openedDuringRun(run);
  await openList(run);
  await visit(run);
  await open("ask");
  await echoed(run, "y");
  run.type(CTRL_RIGHT_BRACKET);
  await run.shown(/1 question for you\n+enter types in it/);
  run.type(ESC);
  await run.shown("↑↓ select · enter choose · esc no answer");
  run.type("\r");
  await run.shown("Chosen.");
  expect(modes(run).otherScreen).toBe(false);
});

test("a single run that ends during a visit closes the terminal and waits for enter and esc", async () => {
  const run = start(["go"], [{ calls: [terminal()] }, { gate: "answer", text: "All done." }], environment());
  await openedDuringRun(run);
  await openList(run);
  await visit(run);
  await open("answer");
  await run.shown("t1 was closed · enter goes back");
  expect(run.child.exitCode).toBeNull();
  run.type("\r");
  await run.shown(/The terminal was closed\. Its program was ended\n+[\s\S]*esc back/);
  run.type(ESC);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("All done.");
  expect(modes(run)).toEqual(IN_THE_SHELL);
});

test("sigterm during a visit leaves the screen of the shell as it was", async () => {
  const run = chat(withTerminal);
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 terminal +↓ open/);
  await openList(run);
  await visit(run);
  run.child.kill("SIGTERM");
  await run.child.exited;
  expect(modes(run)).toEqual(IN_THE_SHELL);
});

test("a host that is lost during a visit leaves the screen of the shell as it was", async () => {
  const run = chat(withTerminal, { JOB_CONTROL: "on" });
  await run.shown(/% CPU[\s\S]*Ask anything[\s\S]*1 terminal +↓ open/);
  await openList(run);
  await visit(run);
  const hosts = pidsIn(project(), join("..", "home", "host-pids"));
  expect(hosts).toHaveLength(1);
  process.kill(hosts[0]!, "SIGKILL");
  await run.child.exited;
  expect(modes(run)).toEqual(IN_THE_SHELL);
});

test("a terminal of another task shows its text and says how to type in it", async () => {
  const steps = [
    { calls: [terminal()] },
    { calls: [["bash", { command: "touch opened" }] as [string, object]] },
    { gate: "never", text: "No." },
  ];
  const background = start(["-b", "serve it"], steps, { ...environment(), JOB_CONTROL: "on" });
  expect(await background.child.exited).toBe(0);
  await until(() => existsSync(join(project().folder, "opened")) || undefined);
  const run = start(["-i"], steps, { ...environment(), JOB_CONTROL: "on" });
  await run.shown(/1 task +↓ open/);
  run.type(DOWN);
  await run.shown(/#1 serve it[\s\S]*t1 · echo ready; cat/);
  run.type(DOWN);
  await run.shown("enter reads · x twice closes · esc back");
  run.type("\r");
  await run.shown(/● t1 · echo ready; cat\nready[\s\S]*To type in it, open task 1 first[\s\S]*Ask anything/);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});
