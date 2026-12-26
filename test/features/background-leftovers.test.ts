import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { bash, calls, createJobsProject, endStarted, gone, pidsIn, type Project } from "~test/support/jobs.ts";
import { finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

const STOPPED = "It left processes running, which were stopped. Run the command without &.";

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

function run(env: Record<string, string>) {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env(""), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
}

test.each([
  ["a server", "sleep 600 & echo $! > pids; echo up"],
  ["a server that ignores TERM", "bash -c \"trap '' TERM; exec sleep 600\" >/dev/null 2>&1 & echo $! > pids; echo up"],
])("%s left by a command that ends is stopped, and the agent hears it", async (_name, command) => {
  const { stdout } = await run(calls(bash(command)));

  expect(stdout).toContain("ended · exit 0");
  expect(stdout).toContain(STOPPED);
  expect(pidsIn(project)).toHaveLength(1);
  await gone(pidsIn(project));
});

test("a command that leaves nothing keeps its exit code and says nothing about processes", async () => {
  const { stdout } = await run(calls(bash("sleep 0.2 & wait; exit 3")));

  expect(stdout).toContain("ended · exit 3");
  expect(stdout).not.toContain(STOPPED);
});

test("a command that times out leaves nothing behind", async () => {
  const { stdout } = await run(calls(bash("sleep 600 & echo $! > pids; sleep 600", { timeout: 1 })));

  expect(stdout).toContain("timed out");
  await gone(pidsIn(project));
});

test("the listing, reading and stopping of background work say what they did", async () => {
  const later = calls(
    ["background", { action: "list" }],
    ["background", { action: "read", id: 1 }],
    ["background", { action: "stop", id: 1 }],
  ).JOB_CALLS;
  const run = startInTerminal(project, ["go"], { ...calls(bash("sleep 600", { endless: true })), LATER_CALLS: later });

  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Listed background work");
  expect(run.display()).toContain("Read the output of sleep 600");
  expect(run.display()).toContain("Stopped sleep 600");
  expect(run.display()).not.toContain("Ran background");
});
