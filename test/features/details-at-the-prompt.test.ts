import { expect, setDefaultTimeout, test } from "bun:test";
import { startInTerminal } from "~test/support/terminal.ts";
import { CTRL_O, count, finished, project, showDetails, start } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test("at the chat prompt, ctrl+o prints the details of the last answer once", async () => {
  const run = startInTerminal(project, ["-i", "go"], { FAUX_SCRIPT: "command" });
  await run.shows("Ask anything");
  run.type(CTRL_O);
  await run.shows("│ two");
  run.type(CTRL_O);
  run.type(CTRL_O);
  await run.shows("Details shown", 2);
  run.type("\r");
  const screen = await finished(run);
  expect(count(screen, "│ two")).toBe(1);
});

test("at the chat prompt, a late ctrl+o prints the last thinking", async () => {
  const run = startInTerminal(project, ["-i", "go"], { FAUX_SCRIPT: "think" });
  await run.shows("Ask anything");
  run.type(CTRL_O);
  await run.shows("Then I answer.");
  run.type("\r");
  expect(count(await finished(run), "Then I answer.")).toBe(1);
});

test("thinking taller than the window is hidden and shown again without repeating", async () => {
  await showDetails();
  const run = start("tallthought");
  await run.shows("idea700 ");
  run.type(CTRL_O);
  await run.shows("Details hidden");
  run.type(CTRL_O);
  const ideas = (await finished(run)).match(/idea\d+/g) ?? [];
  expect(ideas).toHaveLength(new Set(ideas).size);
  expect(ideas).toContain("idea0");
});
