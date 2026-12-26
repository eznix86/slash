import { expect, setDefaultTimeout, test } from "bun:test";
import { commandPid, CTRL_B, ESCAPE, start } from "~test/support/hosted.ts";
import { ended, openFirst, type Project, release, useProjects } from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

const current = async (project: Project) =>
  (await project.run("report", ["sessions"])).stdout.split("\n").find((line) => line.endsWith("\tcurrent")) ?? "none";

async function sentAway() {
  const project = await newProject();
  await project.run("report", ["earlier"]);
  const run = start(project, "survivor");
  await commandPid(project);
  run.type(CTRL_B);
  expect(await run.child.exited).toBe(0);
  return project;
}

test("after Ctrl+B the next prompt starts a new session", async () => {
  const project = await sentAway();
  expect(await current(project)).toBe("none");
  expect((await project.run("report", ["next"])).stdout).toBe("small has seen 1: next\n");
  expect(await current(project)).toContain("\tnext\t");
  await release(project);
  await ended(project);
});

test("opening the task makes its session current once it is left finished", async () => {
  const project = await sentAway();
  await project.run("report", ["next"]);
  const opened = await openFirst(project);
  await opened.shows("Running");
  await release(project);
  await opened.shows("Ask anything");
  expect(await current(project)).toContain("\tnext\t");
  opened.type(ESCAPE);
  expect(await opened.child.exited).toBe(0);
  expect(await current(project)).toContain("\tearlier\t");
});

test("an opened task that is left running does not take the current session", async () => {
  const project = await sentAway();
  await project.run("report", ["next"]);
  const opened = await openFirst(project);
  await opened.shows("Running");
  opened.type(CTRL_B);
  expect(await opened.child.exited).toBe(0);
  expect(await current(project)).toContain("\tnext\t");
  await release(project);
  await ended(project);
});
