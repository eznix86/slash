import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { bash, calls, createJobsProject, endStarted, heardIn, type Project } from "~test/support/jobs.ts";
import { finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const gated = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";
const requests = (count: number) => until(() => (heardIn(project).length >= count ? true : undefined));
const endingsHeard = () =>
  heardIn(project)
    .at(-1)!
    .filter((text) => text.includes("Background command 1 "));

function start(env: Record<string, string>, args: string[]) {
  const child = Bun.spawn([...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env(""), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
}

test("an ending queued in a run that fails is told once, with the next message", async () => {
  const failing = start({ ...calls(bash("echo built")), HOLD_ANSWER: "1" }, ["go"]);
  await requests(2);
  await Bun.sleep(1000);
  await Bun.write(`${project.folder}/answer`, "fail");
  expect((await failing).exitCode).toBe(1);

  await start({}, ["and now"]);
  expect(endingsHeard()).toHaveLength(1);
  await start({}, ["once more"]);
  expect(endingsHeard()).toHaveLength(1);
});

test("stopping a job after ctrl+c starts no run, and the queued ending is told with the next message", async () => {
  const env = { JOB_CONTROL: "off", HOLD_ANSWER: "1", ...calls(bash(gated), bash("sleep 600")) };
  const run = startInTerminal(project, ["-i", "go"], env);
  const shown = (part: RegExp) => until(() => (part.test(run.display()) ? true : undefined));
  await requests(2);
  await Bun.write(`${project.folder}/go`, "");
  await Bun.sleep(1000);
  run.type("\x03");
  await shown(/Ask anything/);
  run.type("/tasks\r");
  await shown(/x twice stops/);
  run.type("x");
  await shown(/press x again to stop/);
  await Bun.sleep(200);
  run.type("x");
  await Bun.sleep(1000);
  run.type("\x1b");
  await shown(/Ask anything\s*$/);
  expect(heardIn(project)).toHaveLength(2);

  await Bun.write(`${project.folder}/answer`, "");
  run.type("and now\r");
  await shown(/Answer to and now[\s\S]*Ask anything\s*$/);
  expect(endingsHeard()).toHaveLength(1);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});
