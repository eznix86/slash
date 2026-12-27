import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { count, fauxCli, finished, openLine, project, release } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(12_000);

const ticking = "i=0; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do i=$((i+1)); echo tick$i; sleep 0.02; done";

test("a command that ends under a long open message leaves no old line of its group on the screen", async () => {
  const names = ["one", "two", "three"];
  for (const name of names) await Bun.write(join(project.folder, `${name}.txt`), "a\nb\nc\nd\n");
  const edits = names.map((name) => [
    "edit",
    { path: `${name}.txt`, edits: [{ oldText: "b\nc", newText: `${name}B\n${name}C` }] },
  ]);
  const env = { FAUX_SCRIPT: "moving", MOVING_ROUNDS: JSON.stringify([[...edits, ["bash", { command: ticking }]]]) };
  const run = startInTerminal({ ...project, command: [process.execPath, fauxCli] }, ["go"], env, {
    columns: 60,
    rows: 20,
  });
  await run.shows("Running i=0");

  await openLine(run, "please keep this short and clear ".repeat(20));
  await Bun.sleep(300);
  await release();
  await run.shows("ran a command");
  run.type("\r");

  const screen = await finished(run);
  expect(count(screen, "ran a command")).toBe(1);
  expect(screen).not.toContain("running a command");
  for (const name of names) {
    expect(count(screen, `Edited ${name}.txt`)).toBe(1);
    expect(count(screen, `+ ${name}B`)).toBe(1);
  }
});
