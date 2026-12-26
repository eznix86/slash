import { expect, setDefaultTimeout, test } from "bun:test";
import { CTRL_O, count, finished, start } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test("hidden commands look as before, with a hint while one runs", async () => {
  const run = start("running");
  await run.shows("· ctrl+o");
  const screen = await finished(run);
  expect(screen).toContain("● Ran echo early; sleep 3; echo late ✓\n\nDone with it.");
  expect(screen).not.toContain("│");
});

test("ctrl+o shows and hides the output of a command while it runs", async () => {
  const run = start("running");
  await run.shows("Running echo early");
  run.type(CTRL_O);
  await run.shows("│ early");
  run.type(CTRL_O);
  await run.shows("Details hidden");
  expect(run.display()).not.toContain("│ early");
  run.type(CTRL_O);
  const screen = await finished(run);
  expect(count(screen, "│ early")).toBe(1);
  expect(screen).toContain("✓\n│ early\n│ late\n\nDone with it.");
});

test("a late ctrl+o prints the latest command once below", async () => {
  const run = start("afterwards");
  await run.shows("token40 ");
  expect(run.display()).not.toContain("│ kept-output");
  run.type(CTRL_O);
  await run.shows("│ kept-output");
  run.type(CTRL_O);
  run.type(CTRL_O);
  const screen = await finished(run);
  expect(count(screen, "│ kept-output")).toBe(1);
  expect(count(screen, "● Ran echo kept-output")).toBe(2);
  expect(count(screen, "token0 ")).toBe(1);
  expect(screen.indexOf("│ kept-output")).toBeLessThan(screen.indexOf("token0 "));
});
