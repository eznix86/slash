import { expect, setDefaultTimeout, test } from "bun:test";
import { basename, join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { alertsIn } from "~test/support/alerts.ts";
import { writeInEveryFolder } from "~test/support/copies.ts";
import { hostPids, openFirst, shown } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, records, ended, answerOf, ran } = useAgentTasks();

const RUN = "Run this? pushes to a remote";
const push = doing(["bash", { command: "git push origin main" }]);
const CTRL_B = "\x02";
const CTRL_C = "\x03";

const fauxCli = join(import.meta.dir, "..", "support", "faux-cli.ts");
const notified = () => alertsIn(join(project().root, "alerts"));

async function notifying() {
  const env = { ALERT_FILE: join(project().root, "alerts") };
  await ran(["settings", "notifications", "on"], env);
  return env;
}

const waiting = () => until(async () => ((await ran(["tasks"])).stdout.includes("waiting for you") ? true : undefined));

test("a background task waits for the answer, says so, and goes on when it is opened and answered", async () => {
  const env = await notifying();
  await ran(["-b", push], env);
  await waiting();
  await until(() => notified().length === 1 || undefined);
  expect(notified()[0]).toEqual({ title: push, line: `Waits for you · ${basename(project().folder)}` });
  const opened = await openFirst(project());
  await shown(opened, RUN);
  expect(opened.display()).toContain("asked by task 1");
  await opened.shows("y once");
  opened.type("y");
  await opened.shows("Ask anything");
  expect(opened.display()).toContain("not a git repository");
  opened.type("\x1b");
  await opened.child.exited;
  await ended(1);
  expect(answerOf(1)).toContain("not a git repository");
});

test("Ctrl+B sends the run away with its question open, and the notification is sent", async () => {
  const env = await notifying();
  const run = startInTerminal(project(), [push], env);
  await run.shows(RUN);
  expect(notified()).toEqual([]);
  run.type(CTRL_B);
  expect(await run.child.exited).toBe(0);
  await waiting();
  await until(() => notified().length === 1 || undefined);
  const opened = await openFirst(project());
  await shown(opened, RUN);
  opened.type(CTRL_C + CTRL_C);
  await opened.shows("Ask anything");
  opened.type("\x1b");
  await opened.child.exited;
});

test("a question survives the death of the process that asked it, and the next run shows it again", async () => {
  const run = startInTerminal(project(), [push]);
  await run.shows(RUN);
  for (const pid of hostPids(project())) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await run.child.exited;
  const resumed = startInTerminal(project(), ["and now"]);
  await resumed.shows("Resuming the unfinished run");
  await resumed.shows(RUN);
  await resumed.shows("y once");
  resumed.type("y");
  expect(await resumed.child.exited).toBe(0);
  expect(resumed.display()).toContain("not a git repository");
});

test("a run without a terminal that resumes a pending question refuses it and does not wait", async () => {
  const choices = ["a", "b"].map((label) => ({ label, explanation: "" }));
  const run = startInTerminal(project(), [doing(["ask_user", { question: "Which?", choices }])]);
  await run.shows("● Which?");
  for (const pid of hostPids(project())) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await run.child.exited;
  const resumed = await ran(["and now"]);
  expect(resumed.exitCode).toBe(0);
  expect(records()).toEqual([]);
});

test("a subagent's risky command says who asks, and Ctrl+C stops the run with the question", async () => {
  const scripted = { ...project(), command: [process.execPath, fauxCli] };
  const run = startInTerminal(scripted, ["go"], { FAUX_SCRIPT: "shipping" });
  await run.shows(RUN);
  expect(run.display()).toContain('asked by the subagent "ship it"');
  run.type(CTRL_C + CTRL_C);
  expect(await run.child.exited).toBe(130);
});

test("a subagent that asks while the chat waits at the prompt is answered there, and the draft stays", async () => {
  const scripted = { ...project(), command: [process.execPath, fauxCli] };
  const run = startInTerminal(scripted, ["-i", "go"], { FAUX_SCRIPT: "behind" });
  await run.shows("1 agent   ");
  run.type("half a thought");
  await run.shows("half a thought");
  await Bun.write(join(project().folder, "go"), "");
  await shown(run, RUN);
  await Bun.sleep(100);
  await run.shows("y once");
  run.type("y");
  await shown(run, /not a git repository[\s\S]*› half a thought|› half a thought\s*$/);
  run.type("\x03");
  await run.child.exited;
});

test("in the chat of a task Ctrl+B leaves a question at the prompt open, and n there does not leave the chat", async () => {
  const scripted = { ...project(), command: [process.execPath, fauxCli] };
  const first = startInTerminal(scripted, ["-b", "go"], { FAUX_SCRIPT: "behind" });
  expect(await first.child.exited).toBe(0);
  await writeInEveryFolder(project(), "go");
  await waiting();
  const opened = await openFirst(project());
  await shown(opened, RUN);
  await Bun.sleep(100);
  opened.type(CTRL_B);
  await opened.shows("Task 1 works in the background");
  expect(await opened.child.exited).toBe(0);
  const again = await openFirst(project());
  await shown(again, RUN);
  await Bun.sleep(100);
  await again.shows("y once");
  again.type("n");
  await again.shows("Why not?");
  again.type("\r");
  await shown(again, /not allowed by the user[\s\S]*Ask anything/);
  again.type("\x1b");
  await again.child.exited;
});
