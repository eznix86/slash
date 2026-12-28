import { expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import {
  asked,
  background,
  ended,
  hostPids,
  hostsOver,
  openFirst,
  type Project,
  release,
  type Run,
  shown,
  useProjects,
} from "~test/support/open-task.ts";
import { openLine } from "~test/support/steering-run.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();
const ESCAPE = "\x1b";
const CTRL_B = "\x02";
const CTRL_C = "\x03";

async function opened(script: string) {
  const project = await newProject();
  await background(project, script);
  await asked(project);
  const run = await openFirst(project);
  await run.shows("Thinking");
  return { project, run };
}

const listed = async (project: Project) => (await project.run("report", ["tasks"])).stdout.split("\t")[1];
const exited = async (run: Run) => {
  expect(await run.child.exited).toBe(0);
  expect(run.raw().lastIndexOf("\x1b[?25h")).toBeGreaterThan(run.raw().lastIndexOf("\x1b[?25l"));
};

async function goesOnToTheEnd(project: Project) {
  expect(await listed(project)).toBe("running");
  await release(project);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
}

test("the live line counts from the start of the run, with its tokens", async () => {
  const project = await newProject();
  await background(project, "opened");
  await Bun.sleep(2100);
  const run = await openFirst(project);
  await run.shows("Working");
  await shown(run, /Working \([2-9]s\) · .*↑/);
  run.type(CTRL_B);
  await run.child.exited;
});

test("steering and queued messages work, then the task waits for you until Esc", async () => {
  const { project, run } = await opened("held");
  await openLine(run, "after\t");
  await run.shows("› after · queued");
  await openLine(run, "now\r", 2);
  await run.shows("› now · queued");
  await release(project);
  await run.shows("Ask anything");
  expect(run.display()).toContain("› after\n\n\n› now\n");
  expect(await listed(project)).toBe("waiting for you");
  run.type("more\r");
  await run.shows("small has seen 4: more");
  await run.shows("Ask anything", 2);
  run.type(ESCAPE);
  await exited(run);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
});

test("Ctrl+B says that the task goes on and leaves it running", async () => {
  const { project, run } = await opened("held");
  run.type(CTRL_B);
  await run.shows("Task 1 works in the background: go · / tasks to look");
  await exited(run);
  await goesOnToTheEnd(project);
});

test("closing the terminal of an opened task does not stop it", async () => {
  const { project, run } = await opened("held");
  run.child.terminal!.close();
  run.child.kill("SIGHUP");
  await run.child.exited;
  await goesOnToTheEnd(project);
});

test("a killed screen leaves the task running", async () => {
  const { project, run } = await opened("held");
  run.child.kill("SIGKILL");
  await run.child.exited;
  await goesOnToTheEnd(project);
});

test("Ctrl+C stops the run and says so, and again leaves", async () => {
  const { project, run } = await opened("held");
  run.type(CTRL_C);
  await run.shows("✗ Interrupted");
  await run.shows("Ask anything");
  run.type(CTRL_C);
  await exited(run);
  expect(await ended(project)).toMatchObject({ kind: "stopped" });
  await hostsOver(project);
});

test("a second screen takes the task from the first, which says that it moved", async () => {
  const { project, run } = await opened("held");
  const second = await openFirst(project);
  await exited(run);
  expect(run.display()).toContain("Moved to another tab");
  await second.shows("Thinking");
  second.type(CTRL_B);
  await exited(second);
  await goesOnToTheEnd(project);
});

test.each([
  ["during a run", false],
  ["at the prompt", true],
])("a task that is stopped from elsewhere %s says so and ends the screen", async (_when, isIdle) => {
  const { project, run } = await opened("held");
  if (isIdle) {
    await release(project);
    await run.shows("Ask anything");
  }
  expect((await project.run("report", ["tasks", "stop", "1"])).stderr).toBe("Task 1 stopped\n");
  await run.shows("Task 1 was stopped");
  await exited(run);
  await hostsOver(project);
});

test.each([
  ["during a run", false],
  ["at the prompt", true],
])("a host that is killed %s leaves a clear line", async (_when, isIdle) => {
  const { project, run } = await opened("held");
  if (isIdle) {
    await release(project);
    await run.shows("Ask anything");
  }
  process.kill(hostPids(project)[0]!, "SIGKILL");
  await run.shows("Task 1 was interrupted before it ended");
  await exited(run);
});

test("a screen that was stopped catches up when it goes on", async () => {
  const { project, run } = await opened("held");
  run.child.kill("SIGSTOP");
  await release(project);
  await until(async () => ((await listed(project)) === "waiting for you" ? true : undefined));
  run.child.kill("SIGCONT");
  await shown(run, "small has seen 1: go");
  await run.shows("Ask anything");
  run.type(ESCAPE);
  await exited(run);
  await hostsOver(project);
});
