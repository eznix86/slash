import { expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { commandPid, start } from "~test/support/hosted.ts";
import { release, useProjects } from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();
const HINT = "you can close the terminal, it goes on";
const soon = { HINT_AFTER: "200" };

test("a long run says that the terminal can be closed, until the next key, and not in the scrollback", async () => {
  const project = await newProject();
  const run = start(project, "survivor", ["go"], soon);
  await commandPid(project);
  await until(() => run.display().includes(HINT) || undefined);
  run.type("\x1b[C");
  await until(() => !run.display().includes(HINT) || undefined);
  await release(project);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain(HINT);
});

test("a run that cannot be sent away never says that the terminal can be closed", async () => {
  const project = await newProject();
  const run = start(project, "survivor", ["go"], { ...soon, FAUX_NO_HOST: "1" });
  await commandPid(project);
  await run.shows("(1s)");
  expect(run.screen()).not.toContain(HINT);
  await release(project);
  expect(await run.child.exited).toBe(0);
});
