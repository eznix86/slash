import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { gone, createJobsProject, endStarted, pidsIn, type Project } from "~test/support/jobs.ts";
import { schedule, withClock } from "~test/support/schedules.ts";
import { shown } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

test("a chat with only schedules ends when its terminal closes", async () => {
  const run = startInTerminal(project, ["-i", "go"], withClock(project, schedule("check the build")));
  await shown(run, /Started\.[\s\S]*Ask anything/);
  run.child.terminal!.close();
  await run.child.exited;
  await gone(pidsIn(project, "../home/host-pids"));
  expect((await project.run("report", ["tasks"])).stdout).toBe("No tasks\n");
});
