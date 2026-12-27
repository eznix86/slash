import { writeInEveryFolder } from "~test/support/copies.ts";
import { expect, setDefaultTimeout, test } from "bun:test";
import { HIDE_CURSOR } from "~/console/rendering/escapes.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { until } from "~test/support/background.ts";
import { CLI, COOKED, MODES, leave, project, shell, useShellProject } from "~test/support/shell-run.ts";

setDefaultTimeout(30_000);
useShellProject();
const UNTIL_DONE = 'until [ -z "$(jobs -r)" ]; do sleep 0.1; done';

test.each([
  ["a run in the background", "command"],
  ["a background run with thinking to show", "think"],
])("%s finishes and is never stopped", async (_name, faux) => {
  const run = shell(faux);
  run.type(`${CLI} go & ${UNTIL_DONE}; jobs; echo "checked $((1+1))"\r`);
  await run.shows("checked 2");
  expect(run.screen()).toContain("% CPU");
  expect(run.screen()).not.toMatch(/Stopped|suspended/);
  await leave(run);
});

test("ctrl+z suspends with the terminal restored, and fg goes on with the keys", async () => {
  const run = shell("running");
  run.type(`${CLI} go\r`);
  await run.shows("Running echo early");
  run.type("\x1a");
  await run.shows("Stopped");
  run.type(`${MODES}; echo "modes $((1+1))"\r`);
  await run.shows("modes 2");
  expect(run.screen()).toContain(`${COOKED}modes 2`);
  const stopped = run.raw().length;
  run.type("fg\r");
  await run.writes(HIDE_CURSOR, stopped);
  run.type("\x0f");
  await run.shows("↑↓ scroll · esc back");
  run.type("\x0f");
  await run.shows("% CPU");
  run.type(`${MODES}; echo "after $((1+1))"\r`);
  await run.shows("after 2");
  expect(run.screen()).toContain(`${COOKED}after 2`);
  await leave(run);
});

test("ctrl+z at the chat prompt suspends, and fg returns to the same prompt", async () => {
  const run = shell("chat");
  run.type(`${CLI} -i\r`);
  await run.shows("Ask anything");
  run.type("half\x1a");
  await run.shows("Stopped");
  run.type(`${MODES}; echo "modes $((1+1))"\r`);
  await run.shows("modes 2");
  expect(run.screen()).toContain(`${COOKED}modes 2`);
  const stopped = run.raw().length;
  run.type("fg\r");
  await run.writes(HIDE_CURSOR, stopped);
  run.type(" way\r");
  await run.shows("small has seen 1: half way");
  await run.shows("Ask anything", 2);
  const prompts = run.screen().split("$ ").length - 1;
  run.type("\x04");
  await run.shows("$ ", prompts + 1);
  run.type(`echo "left $((1+1))"\r`);
  await run.shows("left 2");
  await leave(run);
});

test("ctrl+z on the ctrl+o page gives the shell back, and fg returns to the chat", async () => {
  const run = shell("chat");
  run.type(`${CLI} -i\r`);
  await run.shows("Ask anything");
  run.type("half\x0f");
  await run.shows("↑↓ scroll · esc back");
  run.type("\x1a");
  await run.shows("Stopped");
  run.type(`${MODES}; echo "modes $((1+1))"\r`);
  await run.shows("modes 2");
  expect(run.screen()).toContain(`${COOKED}modes 2`);
  expect(run.raw().lastIndexOf("\x1b[?1049l")).toBeGreaterThan(run.raw().lastIndexOf("\x1b[?1049h"));
  const stopped = run.raw().length;
  run.type("fg\r");
  await run.writes(HIDE_CURSOR, stopped);
  run.type(" way\r");
  await run.shows("small has seen 1: half way");
  await run.shows("Ask anything", 2);
  const prompts = run.screen().split("$ ").length - 1;
  run.type("\x04");
  await run.shows("$ ", prompts + 1);
  await leave(run);
});

test("ctrl+z in an opened task stops only the screen", async () => {
  const run = shell("held");
  const tasks = openTaskStore({ directory: project.home });
  run.type(`${CLI} -b go\r`);
  await run.shows("Task 1 works in its own copy");
  run.type(`${CLI} tasks\r`);
  await run.shows("↑↓ select");
  run.type("\r");
  await run.shows("Thinking");
  run.type("\x1a");
  await run.shows("Stopped");
  await writeInEveryFolder(project, "go");
  await Bun.sleep(500);
  expect(tasks.read(1)?.end).toBeUndefined();
  const stopped = run.raw().length;
  run.type("fg\r");
  await run.writes(HIDE_CURSOR, stopped);
  await run.shows("small has seen 1: go");
  await run.shows("Ask anything");
  run.type("\x1b");
  await until(() => tasks.read(1)?.end);
  await leave(run);
});

test("ctrl+z then bg lets the run finish in the background", async () => {
  const run = shell("running");
  run.type(`${CLI} go\r`);
  await run.shows("Running echo early");
  run.type("\x1a");
  await run.shows("Stopped");
  run.type(`bg; ${UNTIL_DONE}; jobs; echo "checked $((1+1))"\r`);
  await run.shows("checked 2");
  expect(run.screen()).toContain("% CPU");
  expect(run.screen().slice(run.screen().lastIndexOf("bg;"))).not.toMatch(/Stopped|suspended/);
  run.type(`${MODES}; echo "after $((1+1))"\r`);
  await run.shows("after 2");
  expect(run.screen()).toContain(`${COOKED}after 2`);
  await leave(run);
});

test("a run started in the background takes the keys once it is brought forward", async () => {
  const run = shell("running");
  run.type(`${CLI} go &\r`);
  await run.shows("alpha/small");
  await Bun.sleep(800);
  const behind = run.raw().length;
  run.type("fg\r");
  await run.writes(HIDE_CURSOR, behind);
  await run.shows("Running echo early");
  run.type("\x0f");
  await run.shows("↑↓ scroll · esc back");
  run.type("\x0f");
  await run.shows("% CPU");
  await leave(run);
});
