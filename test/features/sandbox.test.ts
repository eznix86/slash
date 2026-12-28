import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { underHome } from "~/config/home.ts";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { isAlive, until } from "~test/support/background.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { canSandbox } from "~test/support/sandbox.ts";

setDefaultTimeout(30_000);
const { project, ran } = useAgentTasks();

const OUTSIDE = process.platform === "darwin" ? "/Users/Shared" : homedir();
const bash = (command: string): [string, object] => ["bash", { command }];
const turnedOn = (sandbox = "on") => project().save({ sandbox, asksBeforeRisky: false });

async function outside() {
  const folder = await mkdtemp(join(OUTSIDE, "slash-sandbox-test-"));
  return {
    file: join(folder, "written"),
    [Symbol.asyncDispose]: () => rm(folder, { recursive: true, force: true }),
  };
}

const asked = async (run: ReturnType<typeof startInTerminal>) => {
  await run.shows("Allow this?");
  await run.shows("y once");
};

test.skipIf(!canSandbox)("a write outside the project is asked about, and y runs the command again", async () => {
  await turnedOn();
  await using place = await outside();
  const run = startInTerminal(project(), [doing(bash(`echo ran >> runs; echo hi > ${place.file}`))]);
  await asked(run);
  expect(run.display()).toContain("The sandbox blocked writing.\n  A yes runs the command again from the beginning.");
  expect(run.display()).toContain("g everywhere");
  expect(existsSync(place.file)).toBe(false);
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(await readFile(place.file, "utf8")).toBe("hi\n");
  expect(await readFile(join(project().folder, "runs"), "utf8")).toBe("ran\nran\n");
});

test.skipIf(!canSandbox)("g saves the file and never the command, and the next run is not asked", async () => {
  await turnedOn();
  await using place = await outside();
  const write = doing(bash(`echo hi > ${place.file}`));
  const run = startInTerminal(project(), [write]);
  await asked(run);
  run.type("g");
  expect(await run.child.exited).toBe(0);
  expect(await project().read("allowed.json")).toEqual([
    { key: `sandbox write ${place.file}`, covers: `write ${underHome(place.file)}` },
  ]);
  await rm(place.file);
  const again = startInTerminal(project(), [write]);
  expect(await again.child.exited).toBe(0);
  expect(again.display()).not.toContain("Allow this?");
  expect(existsSync(place.file)).toBe(true);
});

test.skipIf(!canSandbox)("a site that is not allowed is held for a question that names it", async () => {
  await turnedOn();
  const run = startInTerminal(project(), [doing(bash("curl -sS -m 20 http://nowhere.invalid/ -o page"))]);
  await asked(run);
  expect(run.display()).toContain("holds a connection to a new site");
  expect(run.display()).toContain("nowhere.invalid");
  run.type("n");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(existsSync(join(project().home, "allowed.json"))).toBe(false);
});

test.skipIf(!canSandbox)("without a terminal a block is an error for the agent and nothing waits", async () => {
  await turnedOn();
  await using place = await outside();
  const { stdout, exitCode } = await ran([doing(bash(`echo hi > ${place.file}`))]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain(`writing ${place.file} is not allowed. It is noted for the user.`);
  expect(existsSync(place.file)).toBe(false);
});

test.skipIf(!canSandbox)("a background command that is blocked asks, and says who asks", async () => {
  await turnedOn();
  await using place = await outside();
  const run = startInTerminal(project(), [doing(["bash", { command: `echo hi > ${place.file}`, background: true }])]);
  await asked(run);
  expect(run.display()).toContain("asked by a background command");
  run.type("y");
  await until(() => existsSync(place.file) || undefined);
  expect(await run.child.exited).toBe(0);
});

test.skipIf(!canSandbox)("background leaves a run that is not a job outside the sandbox", async () => {
  await turnedOn("background");
  await using place = await outside();
  const { exitCode } = await ran([doing(bash(`echo hi > ${place.file}`))]);
  expect(exitCode).toBe(0);
  expect(existsSync(place.file)).toBe(true);
});

test.skipIf(!canSandbox)("esc stops a sandboxed command with all that it started", async () => {
  await turnedOn();
  const run = startInTerminal(project(), [doing(bash("sleep 30 & echo $! > pid; wait"))]);
  const written = join(project().folder, "pid");
  const pid = await until(() => (existsSync(written) && Number(readFileSync(written, "utf8"))) || undefined);
  run.type("\x1b");
  await until(() => (process.platform === "darwin" ? !isAlive(pid) : run.display().includes("Stopped")) || undefined);
  expect(await run.child.exited).toBe(0);
});

test.skipIf(!canSandbox)("after esc stops a command, the next one can still ask for a site", async () => {
  await turnedOn();
  const run = startInTerminal(project(), ["-i"]);
  await run.shows("Ask anything");
  run.type(`${doing(bash("echo $$ > pid; sleep 30"))}\r`);
  await until(() => existsSync(join(project().folder, "pid")) || undefined);
  run.type("\x1b");
  await run.shows("again stops the answer");
  run.type("\x1b");
  await run.shows("Ask anything", 2);
  run.type(doing(bash("curl -sS -m 20 http://nowhere.invalid/ -o page")));
  await run.shows("nowhere.invalid");
  run.type("\r");
  await asked(run);
  expect(run.display()).toContain("nowhere.invalid");
  run.type("n");
  run.type("\r");
  await run.shows("Ask anything", 3);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});

test.skipIf(!canSandbox)("a yes to the question before a command does not open the sandbox", async () => {
  await project().save({ sandbox: "on" });
  await using place = await outside();
  const run = startInTerminal(project(), [doing(bash(`echo hi > ${place.file}`))]);
  await run.shows("Run this command?");
  await run.shows("y once");
  run.type("g");
  await until(() => /Allow this\?[^]*y once/.test(run.display()) || undefined);
  expect(existsSync(place.file)).toBe(false);
  run.type("n");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(existsSync(place.file)).toBe(false);
});

test.skipIf(!canSandbox)("with a damaged allowed.json the sandbox asks, names the file and offers no g", async () => {
  await turnedOn();
  await writeFile(join(project().home, "allowed.json"), "{");
  await using place = await outside();
  const run = startInTerminal(project(), [doing(bash(`echo hi > ${place.file}`))]);
  await asked(run);
  expect(run.display()).toContain("is damaged");
  expect(run.display()).not.toContain("g everywhere");
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(await readFile(place.file, "utf8")).toBe("hi\n");
});

test.skipIf(!canSandbox)("after a crash, a file question of the sandbox is gone with its command", async () => {
  await turnedOn();
  await using place = await outside();
  const crashed = startInTerminal(project(), [doing(bash(`echo hi > ${place.file}`))], { JOB_CONTROL: "off" });
  await asked(crashed);
  crashed.child.kill("SIGKILL");
  await crashed.child.exited;
  const again = startInTerminal(project(), ["-i"], { JOB_CONTROL: "off" });
  await again.shows("Ask anything");
  await Bun.sleep(500);
  expect(again.display()).not.toContain("Allow this?");
  again.type("\x1b");
  expect(await again.child.exited).toBe(0);
  expect(existsSync(place.file)).toBe(false);
});
