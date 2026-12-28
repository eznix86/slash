import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { inAnyFolder } from "~test/support/copies.ts";
import { appears, CTRL_B, CTRL_C, ESCAPE } from "~test/support/hosted.ts";
import { openFirst, useProjects } from "~test/support/open-task.ts";
import { count, finished, HELP, openLine, project, release } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const newProject = useProjects();

const STOPPED = "Stopped 1 command · again stops the answer";
const TOLD = "The user stopped this command. Do not run it again";

const gate = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.02; done";
const running = (mark: string) => `echo before; echo $$ > ${mark}; ${gate}; echo after`;

type Call = readonly [string, object];

const bash = (command: string): Call => ["bash", { command }];

const rounds = (...calls: Call[][]) => ({ FAUX_SCRIPT: "moving", MOVING_ROUNDS: JSON.stringify(calls) });

function start(calls: Call[][], { args = ["go"], env = {}, size = { columns: 120, rows: 40 } } = {}) {
  return startInTerminal(project, args, { ...rounds(...calls), ...env }, size);
}

const pid = (name: string) =>
  until(() => {
    const file = join(project.folder, name);
    const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
    return text ? Number(text) : undefined;
  });

test.each([
  ["Ctrl+C", CTRL_C],
  ["Esc", ESCAPE],
])("%s stops the command in front, and the answer goes on", async (_name, key) => {
  const run = start([[bash(running("pid"))]]);
  const command = await pid("pid");
  await run.shows("esc stops it");
  run.type(key);
  await run.shows(STOPPED);
  const screen = await finished(run);
  expect(screen).toContain(TOLD);
  expect(screen).toContain("● Stopped echo before");
  expect(screen).not.toContain("[error]");
  expect(isAlive(command)).toBe(false);
});

test("a second press stops the whole answer, also when a new command runs", async () => {
  const run = start([[bash(running("first"))], [bash(running("second"))]]);
  await pid("first");
  run.type(CTRL_C);
  const command = await pid("second");
  run.type(CTRL_C);
  const screen = await finished(run, 130);
  expect(screen).toContain("Interrupted");
  expect(count(screen, STOPPED)).toBe(1);
  await until(() => (isAlive(command) ? undefined : true));
});

test("with nothing in front, Esc stops the answer at once", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "held" });
  await appears(project, "requests");
  run.type(ESCAPE);
  expect(await finished(run, 130)).toContain("Interrupted");
});

test("a SIGINT sent with kill stops the answer at once, with a command in front", async () => {
  const run = start([[bash(running("pid"))]]);
  const command = await pid("pid");
  run.child.kill("SIGINT");
  const screen = await finished(run, 130);
  expect(screen).not.toContain("Stopped 1 command");
  await until(() => (isAlive(command) ? undefined : true));
});

test("Ctrl+C closes a choice, also before it takes answer keys, and the answer goes on", async () => {
  const question = {
    question: "Which database?",
    choices: ["Postgres", "SQLite"].map((label) => ({ label, explanation: label })),
  };
  const run = start([[["ask_user", question]]]);
  await run.shows("answer keys work after a short pause");
  run.type(CTRL_C);
  const screen = await finished(run);
  expect(screen).toContain("The user gave no answer");
  expect(screen).not.toContain("Interrupted");
});

test("Esc refuses an approval without a reason, and a second press stops the answer", async () => {
  const run = start([[bash("git push origin main")], [bash(running("pid"))]]);
  await run.shows("Run this command?");
  run.type(ESCAPE);
  await pid("pid");
  run.type(CTRL_C);
  const screen = await finished(run, 130);
  expect(screen).toContain("Interrupted");
  expect(screen).not.toContain("Why not?");
});

test("with a steering line open, the first Esc only closes the line", async () => {
  const run = start([[bash(running("pid"))]]);
  const command = await pid("pid");
  await openLine(run, "half");
  run.type(ESCAPE);
  await Bun.sleep(300);
  expect(run.display()).not.toContain(HELP);
  expect(isAlive(command)).toBe(true);
  run.type(ESCAPE);
  await run.shows(STOPPED);
  await finished(run);
});

test("while only a background command is waited for, Esc stops nothing, also just after a first press", async () => {
  const background: Call = ["bash", { command: running("behind"), background: true }];
  const run = start([[background, bash(running("front"))]]);
  const behind = await pid("behind");
  await pid("front");
  run.type(ESCAPE);
  await run.shows("Waiting for 1 command");
  run.type(ESCAPE);
  await Bun.sleep(300);
  expect(run.child.exitCode).toBeNull();
  expect(isAlive(behind)).toBe(true);
  await release();
  await finished(run);
});

test("Esc in the reason field goes one step back, also just after a first press", async () => {
  const run = start([[bash(running("pid"))], [bash("git push origin main")]]);
  await pid("pid");
  run.type(CTRL_C);
  await run.shows("y once");
  run.type("n");
  await run.shows("Why not?");
  run.type(ESCAPE);
  await run.shows("y once", 2);
  expect(run.child.exitCode).toBeNull();
  run.type("n");
  await run.shows("Why not?", 2);
  run.type("\r");
  await finished(run);
});

test("in a task that runs in a host, the first press stops only the command", async () => {
  const hosted = await newProject();
  const run = startInTerminal(hosted, ["go"], rounds([bash(running("pid"))]));
  const command = await until(() => {
    const file = inAnyFolder(hosted, "pid");
    const text = file ? readFileSync(file, "utf8").trim() : "";
    return text ? Number(text) : undefined;
  });
  run.type(CTRL_B);
  expect(await run.child.exited).toBe(0);
  const opened = await openFirst(hosted);
  await opened.shows("esc stops it");
  opened.type(CTRL_C);
  await opened.shows(STOPPED);
  await opened.shows(TOLD);
  await until(() => (isAlive(command) ? undefined : true));
  await opened.shows("Ask anything");
  opened.type(ESCAPE);
});

test("in a chat, a press right after the answer has ended does not leave the chat", async () => {
  const run = start([[bash(running("pid"))]], { args: ["-i"] });
  await run.shows("Ask anything");
  run.type("go\r");
  await pid("pid");
  run.type(CTRL_C);
  await run.shows(STOPPED);
  await run.shows("Ask anything", 2);
  run.type(CTRL_C);
  await Bun.sleep(300);
  expect(run.child.exitCode).toBeNull();
  run.type("still here");
  await run.shows("still here");
  await release();
  run.child.kill("SIGKILL");
});

test("in 30 columns the press and its line still work", async () => {
  const run = start([[bash(running("pid"))]], { size: { columns: 30, rows: 30 } });
  await pid("pid");
  await run.shows("Running");
  run.type(ESCAPE);
  await run.shows("again");
  await finished(run);
  expect(run.display().replace(/\s+/g, " ")).toContain(STOPPED);
});
