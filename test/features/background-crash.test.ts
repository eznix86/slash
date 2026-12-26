import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { agent, calls, createJobsProject, endStarted, heardIn, type Project, pidsIn } from "~test/support/jobs.ts";
import { finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const asked = () => heardIn(project).filter((users) => users[0] === "wait and look").length;
const askedAgain = (times: number) => until(() => (asked() >= times ? true : undefined));
const toldTheEnding = () =>
  heardIn(project).some((users) => users.some((text) => text.includes('Background subagent 1 "wait and look" ended')));

function start(env: Record<string, string>, args: string[]) {
  return Bun.spawn([...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env(""), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("a subagent that crashed too often has ended, and a run does not wait for it", async () => {
  let warned = "";
  for (let crash = 1; crash <= 8 && !warned.includes("was cut off"); crash++) {
    const before = heardIn(project).length;
    const child = start(crash === 1 ? calls(agent("wait and look")) : {}, ["go"]);
    await until(() => (heardIn(project).length > before ? true : undefined));
    await Bun.sleep(300);
    child.kill("SIGKILL");
    warned = (await finished(child)).stderr;
  }
  expect(warned).toContain("was cut off");

  const last = start({}, ["and now"]);
  const giveUp = setTimeout(() => last.kill("SIGKILL"), 8000);
  const { exitCode } = await finished(last);
  clearTimeout(giveUp);

  expect(exitCode).toBe(0);
  expect(toldTheEnding()).toBe(true);
});

const places: [string, Record<string, string>][] = [
  ["in one process", { JOB_CONTROL: "off" }],
  ["in a host", {}],
];

for (const [name, env] of places) {
  test(`a reopened chat resumes the subagent that a crash cut off, ${name}`, async () => {
    const crashed = startInTerminal(project, ["-i", "go"], { ...env, ...calls(agent("wait and look")) });
    await until(() => (crashed.display().match(/1 agent +↓ open/) ? true : undefined));
    await askedAgain(1);
    for (const pid of pidsIn(project, "../home/host-pids")) process.kill(pid, "SIGKILL");
    crashed.child.kill("SIGKILL");
    await crashed.child.exited;

    const reopened = startInTerminal(project, ["-i"], env);
    await askedAgain(2);
    if (!("JOB_CONTROL" in env)) {
      reopened.type("\x02");
      expect(await reopened.child.exited).toBe(0);
    }
    await Bun.write(`${project.folder}/go`, "");
    await until(() => (toldTheEnding() ? true : undefined));
    if ("JOB_CONTROL" in env) {
      await until(() => /Heard:[\s\S]*Ask anything\s*$/.test(reopened.display()) || undefined);
      reopened.type("\x04");
      expect(await reopened.child.exited).toBe(0);
    }
  });
}
