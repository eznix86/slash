import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { shown } from "~test/support/open-task.ts";

import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
const { project, ran } = useAgentTasks();
const fauxCli = join(import.meta.dir, "..", "support", "faux-cli.ts");

const RUN = "Run this? pushes to a remote";
const YN = "y once";
const CHOOSE = "enter choose";
const bash = (command: string): [string, object] => ["bash", { command }];
const push = bash("git push origin main");
const database: [string, object] = [
  "ask_user",
  {
    question: "Which database?",
    choices: [
      { label: "Postgres", explanation: "already in compose.yaml" },
      { label: "SQLite", explanation: "one file, no server" },
    ],
  },
];
const start = (...calls: [string, object][]) => startInTerminal(project(), [doing(...calls)]);
const finished = async (run: ReturnType<typeof start>) => {
  expect(await run.child.exited).toBe(0);
  return run.display();
};

test("without a terminal a risky command is refused and a question gets an error, and nothing waits", async () => {
  const { stdout, exitCode } = await ran([doing(push, database)]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("Tool call blocked: nobody can approve it here. It pushes to a remote, so it did not run.");
  expect(stdout).toContain("Nobody can answer here: this run has no terminal to ask on.");
});

test("y runs the command once, and the next one is asked again", async () => {
  const run = start(push);
  await run.shows(YN);
  expect(run.display()).toContain("  git push origin main");
  expect(run.display()).toContain("y once · a always in this session: git push origin main · g everywhere · n no");
  await run.shows("y once");
  run.type("y");
  expect(await finished(run)).toContain("not a git repository");
  const again = start(push);
  await again.shows(YN);
  again.type("y");
  await finished(again);
});

test("a allows the same command in the same folder in this session only", async () => {
  const run = start(push);
  await run.shows(YN);
  run.type("a");
  await finished(run);
  const same = start(push);
  expect(await finished(same)).not.toContain(RUN);
  const elsewhere = start(bash("git push origin other"));
  await elsewhere.shows(YN);
  elsewhere.type("n");
  await elsewhere.shows("Why not?");
  elsewhere.type("\r");
  await finished(elsewhere);
});

test("g runs the command and keeps it for later sessions", async () => {
  const run = start(push);
  await run.shows(YN);
  run.type("g");
  await finished(run);
  const later = start(push);
  expect(await finished(later)).not.toContain(RUN);
  expect(await project().read("allowed.json")).toMatchObject([{ covers: "git push origin main" }]);
});

test("n asks for a reason, and the agent gets the refusal and the reason", async () => {
  const run = start(push);
  await run.shows(YN);
  run.type("n");
  await run.shows("Why not?");
  run.type("wait for review\r");
  const screen = await finished(run);
  expect(screen).toContain("not allowed by the user. Their reason: wait for review It did not run.");
  expect(screen).toContain("Couldn't run git push origin main · Tool call blocked: not allowed by the user");
});

test("a choice reaches the agent and stays in the transcript as Asked", async () => {
  const run = start(database);
  await run.shows(CHOOSE);
  expect(run.display()).toContain("› Postgres · already in compose.yaml");
  expect(run.display()).toContain("Something else");
  run.type("\r");
  const screen = await finished(run);
  expect(screen).toContain("● Asked: Which database? · Postgres");
  expect(screen).toContain("The user chose: Postgres");
});

test("Something else opens a line for text", async () => {
  const run = start(database);
  await run.shows(CHOOSE);
  run.type("\x1b[B\x1b[B\r");
  await run.shows("Something else:");
  run.type("DuckDB\r");
  expect(await finished(run)).toContain("The user wrote: DuckDB");
});

test("Esc on a question gives no answer, and the agent is told so", async () => {
  const run = start(database);
  await run.shows(CHOOSE);
  run.type("\x1b");
  expect(await finished(run)).toContain("The user gave no answer.");
});

test("several questions wait in a queue while other tool calls go on", async () => {
  const run = start(push, database, bash("echo beside > beside.txt"));
  await run.shows("1 of 2");
  await run.shows("answer keys work after a short pause");
  while (!(await Bun.file(join(project().folder, "beside.txt")).exists())) await Bun.sleep(20);
  const first = run.display().includes(RUN) ? "approval" : "choice";
  await run.shows(first === "approval" ? YN : CHOOSE);
  run.type(first === "approval" ? "y" : "\r");
  await run.shows(first === "approval" ? CHOOSE : YN);
  run.type(first === "approval" ? "\r" : "y");
  await finished(run);
});

test("a half-written steering text stays under the question, which takes keys once it is sent", async () => {
  const scripted = { ...project(), command: [process.execPath, fauxCli] };
  const run = startInTerminal(scripted, ["go"], { FAUX_SCRIPT: "asking" });
  await run.shows("Running");
  run.type("/half a thought");
  await run.shows("half a thought");
  await Bun.write(join(project().folder, "go"), "");
  await shown(run, "● Which database?");
  await shown(run, "send or clear your text to answer");
  expect(run.display()).toContain("› half a thought");
  run.type("\r");
  await shown(run, CHOOSE);
  run.type("\r");
  await finished(run);
});

test("the setting off runs risky commands without asking", async () => {
  await ran(["settings", "risky-actions", "off"]);
  const run = start(push);
  expect(await finished(run)).toContain("not a git repository");
});

test("write outside the folder is asked about, and without a terminal nothing is written", async () => {
  const path = "/usr/local/slash-test-never-written";
  const { stdout } = await ran([doing(["write", { path, content: "x" }])]);
  expect(stdout).toContain("It changes things outside this folder, so it did not run.");
});

test("a command that the user typed with ! is never asked about", async () => {
  const run = startInTerminal(project(), ["-i"]);
  await run.shows("Ask anything");
  run.type("!git push origin main\r");
  await shown(run, "You ran git push origin main · exit 128");
  await shown(run, "Ask anything");
  expect(run.display()).not.toContain(RUN);
  run.type("\x1b");
  await run.child.exited;
});

test("a question under the ctrl+o page is noticed there and answered in the chat", async () => {
  const run = start(bash("sleep 2"), push);
  await run.shows("sleep 2");
  run.type("\x0f");
  await shown(run, /1 question for you\n[^\n]*esc back$/);
  run.type("\x1b");
  await run.shows(YN);
  await run.shows("y once");
  run.type("y");
  expect(await finished(run)).toContain("not a git repository");
});

test("a long command is cut on the line, and ctrl+o shows all of it", async () => {
  const lines = Array.from({ length: 12 }, (_, at) => `echo line-${at}`).join("\n");
  const run = start(bash(`${lines}\ngit push origin main`));
  await run.shows(RUN);
  expect(run.display()).toContain("ctrl+o shows all");
  expect(run.display()).not.toContain("echo line-11");
  run.type("\x0f");
  await shown(run, "echo line-11");
  await run.shows("y once");
  run.type("n\r");
  await finished(run);
});

test("a question takes no answer while a steering text is open", async () => {
  const run = start(push);
  await run.shows(YN);
  run.type("/and");
  await run.shows("send or clear your text to answer");
  run.type("y");
  await run.shows("› andy");
  run.type("\x1b");
  await shown(run, /y once[^\n]*n no\s*$/);
  run.type("y");
  expect(await finished(run)).toContain("not a git repository");
});

test("a question takes no answer while text is typed ahead, until it is cleared", async () => {
  const run = startInTerminal(project(), ["-i", doing(push)]);
  await run.shows(YN);
  run.type("x");
  await run.shows("send or clear your text to answer");
  run.type("y");
  run.type("\x7f");
  run.type("\x7f");
  await shown(run, /y once[^\n]*n no\s*$/);
  run.type("y");
  await run.shows("Ask anything");
  run.type("\x1b");
  await run.child.exited;
});

test("a slash that the agent starts has no terminal, so what it would ask is refused", async () => {
  const nested = `${project().command.join(" ")} --new '${doing(bash("git -C . push origin main"))}'`;
  const { stdout } = await ran([doing(bash(nested))]);
  expect(stdout).toContain("nobody can approve it here. It pushes to a remote");
});
