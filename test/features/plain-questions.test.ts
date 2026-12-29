import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, ran } = useAgentTasks();
const machinesCli = join(import.meta.dir, "..", "support", "machines-cli.ts");

const DUMB = { TERM: "dumb" };
const KEYS = "y once · a in this session · g everywhere · n no: ";
const CTRL_C = "\x03";
const CTRL_D = "\x04";

let sshd: Awaited<ReturnType<typeof startSshd>>;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});

type Call = [string, object];
type Run = ReturnType<typeof startInTerminal>;

const bash = (command: string): Call => ["bash", { command }];
const push = bash("git push origin main");
const which = (several: boolean): Call => [
  "ask_user",
  {
    question: "Which database?",
    several,
    choices: [
      { label: "Postgres", explanation: "already in compose.yaml" },
      { label: "SQLite", explanation: "one file, no server" },
    ],
  },
];
const start = (...calls: Call[]) => startInTerminal(project(), [doing(...calls)], DUMB);

async function answer(run: Run, prompt: string, line: string, times = 1) {
  await run.shows(prompt, times);
  run.type(`${line}\r`);
}

async function ended(run: Run, code = 0) {
  expect(await run.child.exited).toBe(code);
  expect(run.raw()).not.toContain("\x1b");
  return run.screen().replaceAll("\r\n", "\n");
}

test("an approval is printed as plain lines, and y runs the command", async () => {
  const run = start(push);
  await answer(run, KEYS, "y");
  const screen = await ended(run);

  expect(screen).toContain(`⚠ Run this command?\n\n  git push origin main\n\n  It pushes to a remote.\n`);
  expect(screen).toContain(`\n${KEYS}y\n`);
  expect(screen).toContain("not a git repository");
});

test("empty and unknown answers ask again, and n takes a reason on the same line", async () => {
  const run = start(push);
  await answer(run, KEYS, "");
  await answer(run, KEYS, "yes", 2);
  await answer(run, KEYS, "y please", 3);
  await answer(run, KEYS, "n use the other branch", 4);
  const screen = await ended(run);

  expect(screen).toContain("Their reason: use the other branch");
  expect(screen).not.toContain("not a git repository");
});

test.each([
  ["a", "in this session"],
  ["g", "everywhere"],
])("%s allows %s", async (key) => {
  const run = start(push);
  await answer(run, KEYS, key);

  expect(await ended(run)).toContain("not a git repository");
  const saved = await readFile(join(project().home, "allowed.json"), "utf8").catch(() => "");
  expect(saved.includes("git push origin main")).toBe(key === "g");
});

test("text typed before the question is asked for does not answer it", async () => {
  const run = start(push);
  await run.shows("It pushes to a remote.");
  run.type("y\r");
  await answer(run, KEYS, "n");
  const screen = await ended(run);

  expect(screen).not.toContain("not a git repository");
  expect(screen).toContain("not allowed by the user");
});

test("end of input answers no", async () => {
  const run = start(push);
  await run.shows(KEYS);
  run.type(CTRL_D);

  expect(await ended(run)).toContain("not allowed by the user");
});

test.each(["before the answer line", "at the answer line"])("ctrl+c %s stops the run", async (when) => {
  const run = start(push);
  await run.shows(when === "at the answer line" ? KEYS : "It pushes to a remote.");
  run.type(CTRL_C);

  expect(await ended(run, 130)).not.toContain("not a git repository");
});

test("a second question waits for its own pause and its own answer", async () => {
  const run = start(push, bash("git push origin other"));
  await run.shows(KEYS);
  run.type("n\r");
  await run.shows("⚠ Run this command?", 2);
  run.type("y\r");
  await answer(run, KEYS, "n", 2);
  const screen = await ended(run);

  expect(screen).not.toContain("not a git repository");
});

test("a choice is answered by its number", async () => {
  const run = start(which(false));
  await answer(run, "Number: ", "3");
  await answer(run, "Number: ", "1,2", 2);
  await answer(run, "Number: ", "2", 3);
  const screen = await ended(run);

  expect(screen).toContain(
    "● Which database?\n  1  Postgres · already in compose.yaml\n  2  SQLite · one file, no server\n  0  Something else\n",
  );
  expect(screen).toContain("The user chose: SQLite");
});

test("several choices take numbers with commas, and 0 asks for own words", async () => {
  const run = start(which(true));
  await answer(run, "Numbers, with commas: ", "1, 0");
  await answer(run, "Something else: ", "");
  await answer(run, "Something else: ", "DuckDB", 2);
  const screen = await ended(run);

  expect(screen).toContain("Postgres");
  expect(screen).toContain("DuckDB");
});

test("end of input at a choice gives no answer", async () => {
  const run = start(which(false));
  await run.shows("Number: ");
  run.type(CTRL_D);

  expect(await ended(run)).toContain("The user gave no answer.");
});

test.each([
  ["y", 0],
  ["n", 130],
])("the cost question takes %s", async (line, code) => {
  await ran(["settings", "cost-limit", "1"]);
  const run = startInTerminal(project(), [doing(bash("echo step"))], { ...DUMB, FAUX_PRICE: "1.5" });
  await answer(run, "y go on, up to $2.00 · n stop: ", "maybe");
  await answer(run, "n stop: ", line, 2);

  expect(await ended(run, code)).toContain("● This answer has cost $1.50. Go on?\n");
});

test.each(["notes\ry\r", "y\rmore\r", "notes\rg\r", "n\ry\r"])(
  "pasted lines %j answer nothing, and a typed y still works",
  async (pasted) => {
    const run = start(push);
    await run.shows(KEYS);
    run.type(pasted);
    await run.shows(KEYS, 2);
    await Bun.sleep(1000);
    expect(run.child.exitCode).toBeNull();
    expect(run.screen()).not.toContain("not a git repository");
    expect(run.screen()).not.toContain("not allowed");
    run.type("y\r");

    expect(await ended(run)).toContain("not a git repository");
    expect(await readFile(join(project().home, "allowed.json"), "utf8").catch(() => "")).not.toContain("git push");
  },
);

test("ctrl+c still stops a long step after ctrl+d answered a question", async () => {
  const run = start(push, bash("echo started; sleep 30"));
  await run.shows(KEYS);
  run.type(CTRL_D);
  await run.shows("tool bash echo started");
  await Bun.sleep(500);
  run.type(CTRL_C);

  expect(await run.child.exited).toBe(130);
});

const inAShell = (script: string) => {
  const shell = { ...project(), command: ["bash", "--norc", "--noprofile", "-i", "-c", script, ...project().command] };
  return startInTerminal(shell, [doing(push)], DUMB);
};

test.each([
  ["started with &", `set -m; "$0" "$@" & sleep 3; jobs; fg`, false],
  ["stopped with ctrl+z and sent on with bg", `set -m; "$0" "$@"; bg; sleep 3; jobs; fg`, true],
])("a run %s is not stopped by its question, which comes back after fg", async (_name, script, isStopped) => {
  const run = inAShell(script);
  if (isStopped) {
    await run.shows(KEYS);
    run.type("\x1a");
  }
  await run.shows("Running");
  await run.shows("⚠ Run this command?", 2);
  await run.shows(KEYS, isStopped ? 2 : 1);
  run.type("y\r");
  await run.child.exited;

  expect(run.screen()).toContain("not a git repository");
});

async function onMachines(machines: object[], calls: Call[][]) {
  const machine = await createProject({ command: [process.execPath, machinesCli] });
  await machine.save({ asksBeforeRisky: false });
  await writeFile(join(machine.home, "machines.json"), JSON.stringify({ machines }));
  const run = startInTerminal(machine, ["go"], { ...DUMB, FAUX_CALLS: JSON.stringify(calls) });
  return { machine, run };
}

test("a production machine offers only y and n, and hidden characters and long commands show", async () => {
  const lines = Array.from({ length: 30 }, (_, at) => `echo line${at}`);
  const command = [...lines, "git push \u202eniam"].join("\n");
  const web = { host: "alpha", name: "web1", folder: project().root, production: true };
  const { machine, run } = await onMachines([web], [[["bash", { command, machine: "web1" }]]]);
  await answer(run, "y once · n no: ", "a");
  await answer(run, "y once · n no: ", "n", 2);
  const screen = await ended(run);

  expect(screen).toContain("⚠ Run this on web1 (alpha)?  production\n");
  expect(screen).toContain("  echo line0\n");
  expect(screen).toContain("  echo line29\n  git push <U+202E>niam\n");
  expect(screen).not.toContain("in this session");
  await machine.remove();
});

test("pasted numbers answer no form, and a typed number still works", async () => {
  const { machine, run } = await onMachines([], [[["add_machine", { host: "alpha", name: "johnny" }]]]);
  await run.shows("Number: ");
  run.type("1\r2\r");
  await run.shows("Number: ", 2);
  expect(await readFile(join(machine.home, "machines.json"), "utf8").catch(() => "")).not.toContain("johnny");
  run.type("4\r");
  await ended(run);
  await machine.remove();
});

test("a form prints its rows before the numbered choices", async () => {
  const { machine, run } = await onMachines([], [[["add_machine", { host: "alpha", name: "johnny" }]]]);
  await answer(run, "Number: ", "4");
  const screen = await ended(run);

  expect(screen).toContain(
    "⚠ Add this machine?\n  Host    alpha\n  Name    johnny\n  Folder  home folder\n  1  Add it · ",
  );
  await machine.remove();
});
