import { expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { start } from "~test/support/hosted.ts";
import {
  asked,
  ended,
  hostPids,
  hostsOver,
  openFirst,
  type Project,
  release,
  store,
  useProjects,
} from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

async function said(project: Project) {
  const run = start(project, "report", ["help"]);
  expect(await run.child.exited).toBe(0);
  return run.display().split("    ███████████")[0]!;
}

async function inBackground(project: Project, script: string, title: string, id = 1) {
  expect((await project.run(script, ["-b", title])).exitCode).toBe(0);
  await until(() => store(project).read(id)?.end);
  await hostsOver(project);
}

test("the next / on a terminal says once what ended since, in any folder", async () => {
  const project = await newProject();
  await inBackground(project, "report", "fix the login test");
  await inBackground(project, "fail", "write the changelog", 2);
  expect((await project.run("report", ["help"])).stderr).toBe("");
  const lines = await said({ ...project, folder: project.root });
  expect(lines).toBe("Task 1 finished: fix the login test · / tasks\nTask 2 failed: write the changelog · / tasks\n");
  expect(await said(project)).toBe("");
});

test("at most three lines, then how many more", async () => {
  const project = await newProject();
  for (let id = 1; id <= 5; id++) await inBackground(project, "report", `number ${id}`, id);
  const lines = (await said(project)).trim().split("\n");
  expect(lines).toHaveLength(4);
  expect(lines.at(-1)).toBe("and 2 more");
  expect(await said(project)).toBe("");
});

test("a task that was interrupted is announced as that", async () => {
  const project = await newProject();
  await project.run("held", ["-b", "doomed"]);
  await asked(project);
  process.kill(hostPids(project)[0]!, "SIGKILL");
  await hostsOver(project);
  expect(await said(project)).toBe("Task 1 interrupted: doomed · / tasks\n");
});

test("a task that was watched to its end, or stopped, is not announced", async () => {
  const project = await newProject();
  await project.run("held", ["-b", "watched"]);
  const opened = await openFirst(project);
  await opened.shows("Thinking");
  await release(project);
  await opened.shows("Ask anything");
  opened.type("\x1b");
  expect(await opened.child.exited).toBe(0);
  await ended(project);
  await project.run("hang", ["-b", "stopped"]);
  await project.run("report", ["tasks", "stop", "2"]);
  await hostsOver(project);
  expect(await said(project)).toBe("");
});
