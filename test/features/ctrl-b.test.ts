import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { lastExchangeOf } from "~/sessions/session-summary.ts";
import { isAlive } from "~test/support/background.ts";
import { appears, commandPid, CTRL_B, ESCAPE, faultyCli, start } from "~test/support/hosted.ts";
import { ended, hostPids, hostsOver, openFirst, release, shown, store, useProjects } from "~test/support/open-task.ts";
import { openLine } from "~test/support/steering-run.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();
const GOES_ON = "Task 1 works in the background: go · / tasks to look";

test("Ctrl+B leaves the shell command running, and its output is there when the task is opened", async () => {
  const project = await newProject();
  const run = start(project, "survivor");
  const command = await commandPid(project);
  expect((await project.run("report", ["tasks"])).stdout).toBe("No tasks\n");
  run.type(CTRL_B);
  await run.shows(GOES_ON);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("% CPU");
  expect(isAlive(command)).toBe(true);
  const opened = await openFirst(project);
  await opened.shows("Running");
  await release(project);
  await opened.shows("Ask anything");
  expect(opened.display()).toContain("went");
  opened.type(ESCAPE);
  expect(await opened.child.exited).toBe(0);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
});

test("in a chat Ctrl+B says that nothing is running, and during a run it sends the chat away", async () => {
  const project = await newProject();
  const run = start(project, "survivor", ["-i"]);
  await run.shows("Ask anything");
  run.type(CTRL_B);
  await run.shows("Nothing is running");
  run.type("go\r");
  await commandPid(project);
  run.type(CTRL_B);
  await run.shows(GOES_ON);
  expect(await run.child.exited).toBe(0);
  await release(project);
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  expect(store(project).read(1)?.title).toBe("go");
});

test("an unsent steering line is in the input line when the task is opened", async () => {
  const project = await newProject();
  const run = start(project, "survivor");
  await commandPid(project);
  await openLine(run, "half a thought");
  await run.shows("half a thought");
  run.type(CTRL_B);
  await run.shows(GOES_ON);
  const opened = await openFirst(project);
  await shown(opened, "› half a thought");
  opened.type("\r");
  await opened.shows("› half a thought · queued");
  await release(project);
  await opened.shows("Ask anything");
  opened.type(ESCAPE);
  expect(await opened.child.exited).toBe(0);
});

test("a prompt that was just sent in an opened task is not lost by Ctrl+B", async () => {
  const project = await newProject();
  const faulty = { ...project, command: [process.execPath, faultyCli] };
  const first = start(faulty, "held", ["-b", "go"], { FAULT: "mark" });
  expect(await first.child.exited).toBe(0);
  const opened = await openFirst(project);
  await opened.shows("Thinking");
  await release(project);
  await opened.shows("Ask anything");
  opened.type("more\r");
  await appears(project, "held-mark");
  opened.type(CTRL_B);
  await opened.shows("Task 1 works in the background: go · / tasks to look");
  expect(await ended(project)).toMatchObject({ kind: "finished" });
  await release(project, "free-mark");
  await hostsOver(project);
  expect(lastExchangeOf(store(project).read(1)!.session).at(-1)).toMatchObject({ text: "small has seen 2: more" });
});

test("Ctrl+B says that it is not possible when no background process starts", async () => {
  const project = await newProject();
  const run = start(project, "survivor", ["go"], { FAUX_NO_HOST: "1" });
  await commandPid(project);
  expect(run.screen()).toContain("so ctrl+b is not possible in this run");
  run.type(CTRL_B);
  await run.shows("Ctrl+B is not possible in this run");
  await release(project);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("% CPU");
  expect(hostPids(project)).toEqual([]);
});

test("with notifications on, the line after Ctrl+B says that a notification comes", async () => {
  const project = await newProject();
  const run = start(project, "survivor", ["go"], { ALERT_FILE: join(project.root, "alerts") });
  await commandPid(project);
  run.type(CTRL_B);
  await run.shows(GOES_ON);
  await run.shows("you get a notification when it is done");
  await release(project);
  await ended(project);
});
