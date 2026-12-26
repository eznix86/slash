import { writeInEveryFolder } from "~test/support/copies.ts";
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { isAlive, until } from "~test/support/background.ts";
import { agent, bash, calls, createJobsProject, gone, pidsIn, type Project } from "~test/support/jobs.ts";
import { finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  for (const pid of [...pidsIn(project), ...pidsIn(project, "../home/host-pids")]) {
    if (isAlive(pid)) process.kill(pid, "SIGKILL");
  }
  await project.remove();
});

const gated =
  "echo $$ > pids; echo $$ >> pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";
const release = () => writeInEveryFolder(project, "go");
const started = () => until(() => (pidsIn(project).length === 2 ? true : undefined));
const heard = () => {
  const file = `${project.folder}/heard`;
  return existsSync(file) ? readFileSync(file, "utf8") : "";
};

function start(env: Record<string, string>, args = ["go"]) {
  return Bun.spawn([...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env(""), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("ctrl+c on a waiting single run stops the command", async () => {
  const child = start(calls(bash(gated)));
  await started();
  await Bun.sleep(200);

  child.kill("SIGINT");

  expect((await finished(child)).exitCode).toBe(130);
  await gone(pidsIn(project));
});

test("a killed run leaves no command behind, and the next run hears that it was interrupted", async () => {
  const child = start(calls(bash(gated)));
  await started();

  child.kill("SIGKILL");
  await child.exited;
  await gone(pidsIn(project));
  const { stderr, exitCode } = await finished(start({}, ["and now"]));

  expect(exitCode).toBe(0);
  expect(stderr).toMatch(/● echo \$\$ .* interrupted/);
  expect(heard()).toContain("interrupted after");
});

test("a subagent of a killed run goes on in the next run", async () => {
  const child = start(calls(agent("wait and look")));
  await until(() => (heard().includes('["wait and look"]') ? true : undefined));

  child.kill("SIGKILL");
  await child.exited;
  await release();
  const { stdout, exitCode } = await finished(start({}, ["and now"]));

  expect(exitCode).toBe(0);
  expect(stdout).toContain("Report on wait and look");
});

test("ctrl+b while a single run waits keeps the command in a task, which ends when it has", async () => {
  const run = startInTerminal(project, ["go"], calls(bash(gated)));
  await run.shows("ctrl+b background");
  expect(run.screen()).toContain("Waiting for 1 command");

  run.type("\x02");

  expect(await run.child.exited).toBe(0);
  expect(pidsIn(project).every(isAlive)).toBe(true);
  await release();
  const listing = await until(async () => {
    const { stdout } = await finished(start({}, ["tasks"]));
    return stdout.includes("finished") ? stdout : undefined;
  });
  expect(listing).toContain("1\tfinished");
  expect(heard()).toContain("exit 0");
});

test("a background run waits for its command before it ends", async () => {
  const { exitCode } = await finished(start(calls(bash("sleep 0.5; echo built")), ["-b", "go"]));

  expect(exitCode).toBe(0);
  await until(async () => ((await finished(start({}, ["tasks"]))).stdout.includes("finished") ? true : undefined));
  expect(heard()).toContain("built");
});

test("a background run stops an endless command when it ends", async () => {
  const endless = bash("echo $$ > pids; echo $$ >> pids; sleep 600", { endless: true });

  await finished(start(calls(endless), ["-b", "go"]));

  await until(async () => ((await finished(start({}, ["tasks"]))).stdout.includes("finished") ? true : undefined));
  await gone(pidsIn(project));
});

test("tasks stop ends the command that a background run waits for", async () => {
  await finished(start(calls(bash(gated)), ["-b", "go"]));
  await started();

  const { stderr } = await finished(start({}, ["tasks", "stop", "1"]));

  expect(stderr).toContain("Task 1 stopped");
  await gone(pidsIn(project));
});
