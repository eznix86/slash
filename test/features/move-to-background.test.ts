import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isAlive, until } from "~test/support/background.ts";
import { count, fauxCli, finished, openLine, project, release } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const socketCli = join(import.meta.dir, "..", "support", "socket-cli.ts");
const WIRES = [
  ["this process", fauxCli],
  ["a socket", socketCli],
] as const;

const HINT = "› be brief · queued · enter again sends it now";
const MOVED = "so this command now runs in the background as command";

const gate = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.02; done";

const counting = (mark: string) =>
  `echo $$ >> ${mark}; i=0; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do i=$((i+1)); echo line$i; sleep 0.02; done; ` +
  `echo $$ >> ${mark}; echo last$i`;

const bash = (command: string, options: object = {}) => ["bash", { command, ...options }] as const;

type Call = readonly [string, object];

type Started = { cli?: string; size?: { columns: number; rows: number }; args?: string[] };

function startMoving(rounds: Call[][], { cli = fauxCli, size, args = ["go"] }: Started = {}) {
  const env = { FAUX_SCRIPT: "moving", MOVING_ROUNDS: JSON.stringify(rounds) };
  return startInTerminal({ ...project, command: [process.execPath, cli] }, args, env, size);
}

const linesOf = (name: string) => {
  const file = join(project.folder, name);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};

const started = (name = "pids") => until(() => (linesOf(name).length > 0 ? Number(linesOf(name)[0]) : undefined));

function jobLog(job: number) {
  const [path] = new Bun.Glob(`**/jobs/${job}.log`).scanSync({ cwd: project.home, absolute: true });
  return readFileSync(path!, "utf8");
}

test.each(WIRES)("a second Enter over %s gives the model the message while the command goes on", async (_wire, cli) => {
  const run = startMoving([[bash(counting("pids"))]], { cli });
  const pid = await started();
  await openLine(run, "be brief\r");
  await run.shows(HINT);
  run.type("\r");
  await run.shows(`${MOVED} 1`);
  expect(isAlive(pid)).toBe(true);
  expect(linesOf("pids")).toEqual([`${pid}`]);
  await run.shows("Waiting for 1 command");

  await release();
  const screen = await finished(run);
  expect(screen).toContain("Background command 1");
  expect(screen).toContain("ended · exit 0");
  expect(linesOf("pids")).toEqual([`${pid}`, `${pid}`]);
  const printed = jobLog(1).trimEnd().split("\n");
  const total = printed.length - 1;
  expect(total).toBeGreaterThan(0);
  expect(printed).toEqual([...Array.from({ length: total }, (_, at) => `line${at + 1}`), `last${total}`]);
});

test("two Enters typed at once move the command too", async () => {
  const run = startMoving([[bash(counting("pids"))]]);
  const pid = await started();
  await openLine(run, "be brief\r\r");
  await run.shows(`${MOVED} 1`);
  expect(isAlive(pid)).toBe(true);
  await release();
  await finished(run);
});

test.each(["\x1b[13;5u", "\x1b[27;5;13~"])("Ctrl+Enter as %j sends and moves in one press", async (key) => {
  const run = startMoving([[bash(counting("pids"))]]);
  const pid = await started();
  await openLine(run, "be brief");
  run.type(key);
  await run.shows(`${MOVED} 1`);
  expect(isAlive(pid)).toBe(true);
  await release();
  await finished(run);
});

test("commands that run side by side all move", async () => {
  const run = startMoving([[bash(counting("first")), bash(counting("second"))]]);
  await Promise.all([started("first"), started("second")]);
  await openLine(run, "be brief\r\r");
  await run.shows(`${MOVED} 1`);
  await run.shows(`${MOVED} 2`);
  await run.shows("Waiting for 2 commands");
  await release();
  const screen = await finished(run);
  expect(screen).toContain("Background command 1");
  expect(screen).toContain("Background command 2");
});

test("the exit code of a moved command is told", async () => {
  const run = startMoving([[bash(`echo $$ > pids; ${gate}; exit 7`)]]);
  await started();
  await openLine(run, "be brief\r\r");
  await run.shows(`${MOVED} 1`);
  await release();
  expect(await finished(run)).toContain("ended · exit 7");
});

test("a moved command keeps its timeout", async () => {
  const run = startMoving([[bash("echo $$ > pids; sleep 40", { timeout: 2 })]]);
  const pid = await started();
  await openLine(run, "be brief\r\r");
  await run.shows(`${MOVED} 1`);
  await run.shows("ended · timed out");
  await finished(run);
  expect(isAlive(pid)).toBe(false);
});

test("stopping a moved command kills its processes", async () => {
  const command = `echo $$ > pids; sleep 40 & echo $! >> pids; wait`;
  const stop = ["background", { action: "stop", id: 1 }] as const;
  const run = startMoving([[bash(command)], [bash(`${gate}`)], [stop]]);
  await started();
  await openLine(run, "be brief\r\r");
  await run.shows("Running while");
  await release();
  const screen = await finished(run);
  expect(screen).toContain("Stopped echo $$ > pids");
  for (const pid of linesOf("pids").map(Number)) await until(() => (isAlive(pid) ? undefined : true));
});

test("undo puts back what a command changed after it moved", async () => {
  await project.run("report", ["settings", "risky-actions", "off"]);
  await Bun.write(join(project.folder, "a.txt"), "before\n");
  const run = startMoving([[bash(`echo $$ > pids; ${gate}; echo after > a.txt; echo new > b.txt`)]]);
  await started();
  await openLine(run, "be brief\r\r");
  await run.shows(`${MOVED} 1`);
  await release();
  await finished(run);
  expect(await Bun.file(join(project.folder, "a.txt")).text()).toBe("after\n");

  await project.run("report", ["undo", "--yes"]);
  expect(await Bun.file(join(project.folder, "a.txt")).text()).toBe("before\n");
  expect(await Bun.file(join(project.folder, "b.txt")).exists()).toBe(false);
});

test.each(["moved", "in front"])("SIGKILL of slash ends a command that is %s", async (where) => {
  const run = startMoving([[bash("echo $$ > pids; sleep 40 & echo $! >> pids; wait")]]);
  await until(() => linesOf("pids").length === 2 || undefined);
  if (where === "moved") {
    await openLine(run, "be brief\r\r");
    await run.shows(`${MOVED} 1`);
  }
  const pids = linesOf("pids").map(Number);
  expect(pids.every(isAlive)).toBe(true);

  await run.killWithItsHost();

  await until(() => (pids.some(isAlive) ? undefined : true));
});

test("a second Enter with a question on the screen answers it and moves nothing", async () => {
  const ask = [
    "ask_user",
    { question: "Which one?", choices: ["This", "That"].map((label) => ({ label, explanation: "one" })) },
  ] as const;
  const run = startMoving([[bash(gate)], [bash(counting("pids")), ask]]);
  await run.shows("Running");
  await openLine(run, "be brief");
  await release();
  await run.shows("Which one?");
  await rm(join(project.folder, "go"));
  await started();
  run.type("\r\r");
  await Bun.sleep(1000);
  run.type("\r");
  await run.shows(HINT);
  expect(run.screen()).not.toContain("waits for the current step");

  await release();
  const screen = await finished(run);
  expect(screen).not.toContain(MOVED);
  expect(screen).not.toContain("Waiting for 1 command");
});

test("in a chat the hint goes while typed text keeps Enter for the next prompt", async () => {
  const run = startMoving([[bash(counting("pids"))]], { args: ["-i"] });
  await run.shows("›");
  run.type("go\r");
  await started();
  await openLine(run, "be brief\r");
  await run.shows(HINT);
  run.type("next");
  await until(() => (run.display().includes("sends it now") ? undefined : true));
  run.type("\r");
  await Bun.sleep(300);
  run.type("\x15");
  await until(() => run.display().includes(HINT) || undefined);
  expect(run.screen()).not.toContain(MOVED);
  await release();
  await run.shows("Ask anything", 2);
  await run.killWithItsHost();
});

test("a follow-up has no hint and a second Enter leaves the command in front", async () => {
  const run = startMoving([[bash(counting("pids"))]]);
  await started();
  await openLine(run, "after\t");
  await run.shows("› after · queued");
  run.type("\r");
  await Bun.sleep(300);
  expect(run.display()).not.toContain("sends it now");
  await release();
  const screen = await finished(run);
  expect(screen).not.toContain(MOVED);
  expect(screen).not.toContain("waits for the current step");
});

test("with nothing to move a second Enter says that the message waits", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "held" });
  await run.shows("Thinking");
  await openLine(run, "be brief\r");
  await run.shows("› be brief · queued");
  run.type("\r");
  await run.shows("Your message waits for the current step");
  expect(run.display()).not.toContain("sends it now");
  await release();
  expect(count(await finished(run), "small has seen 2: be brief")).toBe(1);
});

test.each([30, 44, 60])("the queued row stays on one line in %i columns", async (columns) => {
  const run = startMoving([[bash(counting("pids"))]], { size: { columns, rows: 30 } });
  await started();
  run.type("/");
  await run.shows("enter send");
  run.type("also fix the login page and its tests\r");
  await run.shows("queued");
  await Bun.sleep(200);
  const row = run
    .display()
    .split("\n")
    .find((line) => line.startsWith("› also"))!;
  expect(row.length).toBeLessThanOrEqual(columns);
  expect(row).toEndWith(columns >= 60 ? "· queued · enter again sends it now" : "· queued");
  await release();
  await finished(run);
});
