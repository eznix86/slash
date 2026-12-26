import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { CTRL_O, finished, project, showDetails, start } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test("ctrl+o shows the thinking while it streams, and the choice is saved", async () => {
  await Bun.write(
    join(project.home, "settings.json"),
    JSON.stringify({ model: { provider: "alpha", modelId: "big" }, theme: "kept" }),
  );
  const run = start("ponder");
  await run.shows("· ctrl+o");
  expect(run.screen()).not.toContain("idea0");
  run.type(CTRL_O);
  await run.shows("idea0 ");
  await run.shows("Details shown");
  const screen = await finished(run);
  expect(screen).toContain("idea299");
  expect(screen).not.toContain("Details shown");
  expect(screen).not.toContain("ctrl+o");
  expect(await project.read("settings.json")).toEqual({
    model: { provider: "alpha", modelId: "big" },
    theme: "kept",
    showDetails: true,
  });
});

test("ctrl+o hides thinking that is still live, and the next run stays hidden", async () => {
  await showDetails();
  const run = start("ponder");
  await run.shows("idea20 ");
  run.type("\x1b[111;5u");
  await run.shows("Details hidden");
  expect(await finished(run)).not.toContain("idea");
  expect(await project.read("settings.json")).toEqual({ showDetails: false });
});

test("two quick presses end as they began", async () => {
  const run = start("ponder");
  await run.shows("Thinking");
  run.type(CTRL_O + CTRL_O);
  await finished(run);
  expect(await project.read("settings.json")).toEqual({ showDetails: false });
});
