import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { agent, bash, calls, createJobsProject, gone, pidsIn, type Project } from "~test/support/jobs.ts";
import { finished } from "~test/support/project.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  for (const pid of pidsIn(project)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      continue;
    }
  }
  await project.remove();
});

function run(env: Record<string, string>, args = ["go"]) {
  const child = Bun.spawn([...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env(""), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
}

test("a single run waits for a background command and the agent hears how it ended", async () => {
  const { stdout, stderr, exitCode } = await run(calls(bash("sleep 1; echo built; exit 2")));

  expect(stdout).toContain("Started.");
  expect(stdout).toContain("Heard: Background command 1 `sleep 1; echo built; exit 2` ended · exit 2 after 1s.");
  expect(stdout).toContain("built");
  expect(stderr).toContain("Waiting for 1 command\n");
  expect(stderr).not.toContain("ctrl+");
  expect(stderr).toMatch(/● sleep 1; echo built; exit 2 ended · exit 2 · 1s/);
  expect(exitCode).toBe(0);
});

test("commands that end together make one message", async () => {
  const { stderr, stdout } = await run(calls(bash("sleep 0.5; echo one"), bash("sleep 0.5; echo two")));

  expect(stderr).toContain("Waiting for 2 commands");
  expect(stdout.match(/Heard:/g)).toHaveLength(1);
  expect(stdout).toContain("command 1");
  expect(stdout).toContain("command 2");
});

test("a single run does not wait for an endless command and stops it at its end", async () => {
  const { stderr, stdout, exitCode } = await run(
    calls(bash("echo $$ > pids; sleep 600 & echo $! >> pids; wait", { endless: true })),
  );

  expect(exitCode).toBe(0);
  expect(stdout).not.toContain("Heard:");
  expect(stderr).toMatch(/● echo \$\$ > pids; .* stopped at the end of the run/);
  await gone(pidsIn(project));
  expect(pidsIn(project)).toHaveLength(2);
});

test("a single run waits for a background subagent and the agent gets its report", async () => {
  await Bun.write(`${project.folder}/go`, "");

  const { stderr, stdout, exitCode } = await run(calls(agent("wait and look")));

  expect(stdout).toContain('Heard: Background subagent 1 "wait and look" ended after');
  expect(stdout).toContain("Report on wait and look");
  expect(stderr).toContain("agent wait and look started in the background");
  expect(stderr).toMatch(/● wait and look ended · \d+s/);
  expect(exitCode).toBe(0);
});

test("no more than ten commands run in the background", async () => {
  const many = Array.from({ length: 11 }, () => bash("sleep 0.4"));

  const { stderr } = await run(calls(...many));

  expect(stderr).toContain("10 commands already run in the background");
});
