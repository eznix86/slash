import { expect, setDefaultTimeout, test } from "bun:test";
import { HIDE_CURSOR } from "~/console/rendering/escapes.ts";
import { CLI, leave, shell, useShellProject } from "~test/support/shell-run.ts";

setDefaultTimeout(20_000);
useShellProject();
const UNTIL_DONE = 'until [ -z "$(jobs -r)" ]; do sleep 0.1; done';
const CURSOR_UP = new RegExp(`${String.fromCharCode(27)}\\[\\d*A`);

function expectNothingDrawnOver(raw: string) {
  expect(raw).not.toContain(HIDE_CURSOR);
  expect(raw).not.toMatch(CURSOR_UP);
  expect(Bun.stripANSI(raw)).not.toContain("Thinking");
  expect(Bun.stripANSI(raw)).toContain("Ran echo early");
  expect(Bun.stripANSI(raw)).toContain("Done with it.");
  expect(Bun.stripANSI(raw)).toContain("% CPU");
}

test("a run started in the background prints what is finished and leaves the screen to the shell", async () => {
  const run = shell("running");
  await run.shows("$ ", 0);
  const before = run.raw().length;
  run.type(`${CLI} go & ${UNTIL_DONE}; echo "checked $((1+1))"\r`);
  await run.shows("checked 2");
  expectNothingDrawnOver(run.raw().slice(before));
  await leave(run);
});

test("after ctrl+z and bg nothing hides the cursor or repaints", async () => {
  const run = shell("running");
  run.type(`${CLI} go\r`);
  await run.shows("Running echo early");
  run.type("\x1a");
  await run.shows("Stopped");
  const stopped = run.raw().length;
  run.type(`bg; ${UNTIL_DONE}; echo "checked $((1+1))"\r`);
  await run.shows("checked 2");
  expectNothingDrawnOver(run.raw().slice(stopped));
  await leave(run);
});
